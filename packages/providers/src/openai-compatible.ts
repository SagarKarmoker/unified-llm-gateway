import type {
  ChatCompletionRequest,
  NormalizedChunk,
  NormalizedCompletion,
  TokenUsage,
} from '@gateway/contracts';
import type { LlmProvider, ProviderHealth } from './provider';
import type { EmbeddingRequest, EmbeddingsPort, NormalizedEmbedding } from './embeddings';

export interface OpenAiCompatibleConfig {
  readonly id: string;
  readonly baseUrl: string;
  readonly apiKey?: string;
  readonly timeoutMs?: number;
}

interface OpenAiUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

/**
 * Any OpenAI-shaped HTTP API (OpenAI, Groq, Together, vLLM, Ollama's compat layer...).
 *
 * Supports/model mapping is handled by `ConfiguredProvider`; this class only speaks HTTP.
 * `requiresPricing` is set because the platform cannot know an arbitrary provider's prices —
 * billing must come from `pricing_rules` instead of a guess.
 */
export class OpenAiCompatibleProvider implements LlmProvider, EmbeddingsPort {
  readonly id: string;
  readonly requiresPricing = true;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(private readonly config: OpenAiCompatibleConfig) {
    this.id = config.id;
    this.baseUrl = config.baseUrl.replace(/\/$/, '');
    this.timeoutMs = config.timeoutMs ?? 30_000;
  }

  supports(): boolean {
    return false; // alias support is declared by the catalog wrapper
  }

  mapModel(modelId: string): string {
    return modelId;
  }

  async chat(request: ChatCompletionRequest, signal: AbortSignal): Promise<NormalizedCompletion> {
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        model: request.model,
        messages: request.messages,
        stream: false,
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(request.max_tokens !== undefined ? { max_tokens: request.max_tokens } : {}),
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
    });

    if (!response.ok) {
      throw new Error(`provider ${this.id} returned ${response.status}: ${(await response.text()).slice(0, 200)}`);
    }

    const body = (await response.json()) as {
      id?: string;
      model?: string;
      choices?: { message?: { content?: string }; finish_reason?: string }[];
      usage?: OpenAiUsage;
    };
    const choice = body.choices?.[0];

    return {
      id: body.id ?? `cmpl_${this.id}`,
      model: body.model ?? request.model,
      provider: this.id,
      content: choice?.message?.content ?? '',
      finishReason: this.mapFinishReason(choice?.finish_reason),
      usage: this.mapUsage(body.usage, request, choice?.message?.content ?? ''),
    };
  }

  async *streamChat(
    request: ChatCompletionRequest,
    signal: AbortSignal,
  ): AsyncIterable<NormalizedChunk> {
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        model: request.model,
        messages: request.messages,
        stream: true,
        stream_options: { include_usage: true },
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(request.max_tokens !== undefined ? { max_tokens: request.max_tokens } : {}),
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
    });

    if (!response.ok || !response.body) {
      throw new Error(`provider ${this.id} returned ${response.status} for a stream`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let usage: TokenUsage | undefined;
    let finishReason: NormalizedCompletion['finishReason'] = 'stop';
    let content = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newline = buffer.indexOf('\n');
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');

        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;

        const event = JSON.parse(data) as {
          choices?: { delta?: { content?: string }; finish_reason?: string }[];
          usage?: OpenAiUsage;
        };
        const delta = event.choices?.[0]?.delta?.content ?? '';
        if (delta) content += delta;
        if (event.choices?.[0]?.finish_reason) {
          finishReason = this.mapFinishReason(event.choices[0].finish_reason);
        }
        if (event.usage) usage = this.mapUsage(event.usage, request, content);
        yield { id: `cmpl_${this.id}`, delta, done: false };
      }
    }

    yield {
      id: `cmpl_${this.id}`,
      delta: '',
      done: true,
      finishReason,
      ...(usage ? { usage } : { usage: this.mapUsage(undefined, request, content) }),
    };
  }

  async health(): Promise<ProviderHealth> {
    return { providerId: this.id, healthy: true, checkedAt: new Date().toISOString() };
  }

  /** Arbitrary provider prices are unknown; billing must resolve a pricing rule (ADR-0008). */
  estimateCostMicro(): bigint {
    return 0n;
  }

  /**
   * OpenAI-shaped embedding call. `data[].index` may arrive in any order, so the vectors are
   * sorted back into request order before they leave the adapter.
   */
  async embeddings(
    request: EmbeddingRequest,
    signal: AbortSignal,
  ): Promise<NormalizedEmbedding> {
    const response = await fetch(`${this.baseUrl}/embeddings`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ model: request.model, input: request.input }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
    });

    if (!response.ok) {
      throw new Error(
        `provider ${this.id} returned ${response.status}: ${(await response.text()).slice(0, 200)}`,
      );
    }

    const body = (await response.json()) as {
      model?: string;
      data?: { embedding?: number[]; index?: number }[];
      usage?: { prompt_tokens?: number; total_tokens?: number };
    };

    const rows = [...(body.data ?? [])].sort((left, right) => (left.index ?? 0) - (right.index ?? 0));

    return {
      model: body.model ?? request.model,
      provider: this.id,
      embeddings: rows.map((row) => row.embedding ?? []),
      usage: {
        promptTokens: body.usage?.prompt_tokens ?? estimateTokens(request.input.join(' ')),
      },
    };
  }

  private headers(): Record<string, string> {
    return {
      'content-type': 'application/json',
      ...(this.config.apiKey ? { authorization: `Bearer ${this.config.apiKey}` } : {}),
    };
  }

  private mapFinishReason(reason: string | undefined): NormalizedCompletion['finishReason'] {
    switch (reason) {
      case 'length':
        return 'length';
      case 'content_filter':
        return 'content_filter';
      case 'tool_calls':
        return 'tool_calls';
      default:
        return 'stop';
    }
  }

  private mapUsage(
    usage: OpenAiUsage | undefined,
    request: ChatCompletionRequest,
    content: string,
  ): TokenUsage {
    return {
      promptTokens: usage?.prompt_tokens ?? estimateTokens(request.messages.map((m) => m.content).join(' ')),
      completionTokens: usage?.completion_tokens ?? estimateTokens(content),
    };
  }
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}
