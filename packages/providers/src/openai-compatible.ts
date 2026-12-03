import { GatewayError, type ChatCompletionRequest, type NormalizedChunk, type NormalizedCompletion, type TokenUsage } from '@gateway/contracts';
import type { LlmProvider, ProviderHealth } from './provider';
import type { EmbeddingRequest, EmbeddingsPort, NormalizedEmbedding } from './embeddings';
import {
  ProviderHttpError,
  ProviderRequestError,
  isCallerAbort,
  isTimeoutError,
} from './provider-error';
import {
  estimateEmbeddingInputTokens,
  estimateMessagesTokens,
  estimateTokens,
  type TokenEstimateOptions,
} from './token-estimate';

export interface OpenAiCompatibleConfig {
  readonly id: string;
  readonly baseUrl: string;
  readonly apiKey?: string;
  readonly timeoutMs?: number;
  /** Explicit token-heuristic divisor for this provider; wins over the env override. */
  readonly charsPerToken?: number;
  /** Environment source for `TOKEN_CHARS_PER_TOKEN_<PROVIDER_ID>` (defaults to `process.env`). */
  readonly env?: Record<string, string | undefined>;
}

/**
 * Request options the public contract has not grown into yet. The adapter forwards them when a
 * caller supplies them, so a richer request does not silently lose sampling or tool parameters.
 */
export interface OpenAiChatRequest extends ChatCompletionRequest {
  readonly top_p?: number;
  readonly max_completion_tokens?: number;
  readonly tools?: readonly unknown[];
  readonly tool_choice?: unknown;
  readonly response_format?: unknown;
  readonly seed?: number;
  readonly presence_penalty?: number;
  readonly frequency_penalty?: number;
  /** Only `1` is supported: the gateway normalises exactly one choice. */
  readonly n?: number;
  /** Not normalised yet, so rejecting is more honest than silently dropping it. */
  readonly logprobs?: boolean;
}

interface OpenAiUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

const RESPONSE_FORMAT_TYPES = new Set(['text', 'json_object', 'json_schema']);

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
  private readonly estimateOptions: TokenEstimateOptions;

  constructor(private readonly config: OpenAiCompatibleConfig) {
    this.id = config.id;
    this.baseUrl = config.baseUrl.replace(/\/$/, '');
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.estimateOptions = {
      providerId: config.id,
      ...(config.charsPerToken !== undefined ? { charsPerToken: config.charsPerToken } : {}),
      ...(config.env ? { env: config.env } : {}),
    };
  }

  supports(): boolean {
    return false; // alias support is declared by the catalog wrapper
  }

  mapModel(modelId: string): string {
    return modelId;
  }

  async chat(request: ChatCompletionRequest, signal: AbortSignal): Promise<NormalizedCompletion> {
    const response = await this.post('/chat/completions', this.requestBody(request, false), signal);

    const body = (await response.json()) as {
      id?: string;
      model?: string;
      choices?: { message?: { content?: string }; finish_reason?: string }[];
      usage?: OpenAiUsage;
    };
    const choice = body.choices?.[0];
    const content = choice?.message?.content ?? '';

    return {
      id: body.id ?? `cmpl_${this.id}`,
      model: body.model ?? request.model,
      provider: this.id,
      content,
      finishReason: this.mapFinishReason(choice?.finish_reason),
      usage: this.mapUsage(body.usage, request, content),
    };
  }

  async *streamChat(
    request: ChatCompletionRequest,
    signal: AbortSignal,
  ): AsyncIterable<NormalizedChunk> {
    const response = await this.post('/chat/completions', this.requestBody(request, true), signal);
    if (!response.body) {
      throw new GatewayError('provider_unavailable', `provider ${this.id} returned an empty stream`, {
        provider: this.id,
      });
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

        let event: {
          choices?: { delta?: { content?: string }; finish_reason?: string }[];
          usage?: OpenAiUsage;
        };
        try {
          event = JSON.parse(data) as typeof event;
        } catch {
          throw new GatewayError('provider_unavailable', `provider ${this.id} sent malformed SSE`, {
            provider: this.id,
          });
        }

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
      usage: usage ?? this.mapUsage(undefined, request, content),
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
    const response = await this.post(
      '/embeddings',
      { model: request.model, input: request.input },
      signal,
    );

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
        promptTokens:
          body.usage?.prompt_tokens ??
          estimateEmbeddingInputTokens(request.input, this.estimateOptions),
      },
    };
  }

  /**
   * ONE place that builds a wire body, so streaming and non-streaming cannot drift. Unsupported
   * options are rejected before any network call: a provider must never receive a request we
   * cannot bill or normalise faithfully.
   */
  private requestBody(request: ChatCompletionRequest, stream: boolean): Record<string, unknown> {
    const extended = request as OpenAiChatRequest;
    this.assertSupportedOptions(extended);

    return {
      model: request.model,
      messages: request.messages,
      stream,
      ...(stream ? { stream_options: { include_usage: true } } : {}),
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      ...(request.max_tokens !== undefined ? { max_tokens: request.max_tokens } : {}),
      ...(extended.max_completion_tokens !== undefined
        ? { max_completion_tokens: extended.max_completion_tokens }
        : {}),
      ...(extended.top_p !== undefined ? { top_p: extended.top_p } : {}),
      ...(request.stop !== undefined ? { stop: request.stop } : {}),
      ...(extended.tools !== undefined ? { tools: extended.tools } : {}),
      ...(extended.tool_choice !== undefined ? { tool_choice: extended.tool_choice } : {}),
      ...(extended.response_format !== undefined
        ? { response_format: extended.response_format }
        : {}),
      ...(extended.seed !== undefined ? { seed: extended.seed } : {}),
      ...(extended.presence_penalty !== undefined
        ? { presence_penalty: extended.presence_penalty }
        : {}),
      ...(extended.frequency_penalty !== undefined
        ? { frequency_penalty: extended.frequency_penalty }
        : {}),
      ...(extended.n !== undefined ? { n: extended.n } : {}),
      ...(request.user !== undefined ? { user: request.user } : {}),
    };
  }

  private assertSupportedOptions(request: OpenAiChatRequest): void {
    const reject = (option: string, message: string): never => {
      throw new ProviderRequestError(option, `provider ${this.id}: ${message}`, this.id);
    };

    if (request.n !== undefined && request.n !== 1) {
      reject('n', `only n=1 is supported, received n=${request.n}`);
    }
    if (request.logprobs) {
      reject('logprobs', 'logprobs are not normalised by the gateway');
    }
    if (request.temperature !== undefined) {
      assertRange(request.temperature, 0, 2, 'temperature', reject);
    }
    if (request.top_p !== undefined) {
      assertRange(request.top_p, 0, 1, 'top_p', reject);
    }
    if (request.presence_penalty !== undefined) {
      assertRange(request.presence_penalty, -2, 2, 'presence_penalty', reject);
    }
    if (request.frequency_penalty !== undefined) {
      assertRange(request.frequency_penalty, -2, 2, 'frequency_penalty', reject);
    }
    if (request.max_tokens !== undefined) {
      assertTokenLimit(request.max_tokens, 'max_tokens', reject);
    }
    if (request.max_completion_tokens !== undefined) {
      assertTokenLimit(request.max_completion_tokens, 'max_completion_tokens', reject);
    }
    if (request.stop !== undefined) {
      const stops = typeof request.stop === 'string' ? [request.stop] : request.stop;
      if (!Array.isArray(stops) || stops.length > 4) {
        reject('stop', 'stop accepts a string or at most 4 strings');
      }
      if (stops.some((value) => typeof value !== 'string' || value.length === 0)) {
        reject('stop', 'stop sequences must be non-empty strings');
      }
    }
    if (request.tools !== undefined) {
      if (!Array.isArray(request.tools) || request.tools.length === 0) {
        reject('tools', 'tools must be a non-empty array');
      }
    }
    if (request.response_format !== undefined && !isResponseFormat(request.response_format)) {
      reject(
        'response_format',
        `response_format.type must be one of ${[...RESPONSE_FORMAT_TYPES].join(', ')}`,
      );
    }
  }

  /** Shared transport: timeout, caller-abort, status mapping and network errors in one place. */
  private async post(path: string, body: unknown, signal: AbortSignal): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(body),
        signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
      });
    } catch (error) {
      if (error instanceof GatewayError) throw error;
      if (signal.aborted) throw error;
      if (isTimeoutError(error) || isCallerAbort(error)) {
        throw new GatewayError(
          'upstream_timeout',
          `provider ${this.id} timed out after ${this.timeoutMs}ms`,
          { provider: this.id, timeoutMs: this.timeoutMs },
        );
      }
      throw new GatewayError(
        'provider_unavailable',
        `provider ${this.id} request failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        { provider: this.id },
      );
    }

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new ProviderHttpError(this.id, response.status, text);
    }
    return response;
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
      promptTokens:
        usage?.prompt_tokens ??
        estimateMessagesTokens(request.messages, this.estimateOptions),
      completionTokens: usage?.completion_tokens ?? estimateTokens(content, this.estimateOptions),
    };
  }
}

function assertRange(
  value: number,
  min: number,
  max: number,
  option: string,
  reject: (option: string, message: string) => never,
): void {
  if (!Number.isFinite(value) || value < min || value > max) {
    reject(option, `${option} must be between ${min} and ${max}, received ${value}`);
  }
}

function assertTokenLimit(
  value: number,
  option: string,
  reject: (option: string, message: string) => never,
): void {
  if (!Number.isInteger(value) || value <= 0) {
    reject(option, `${option} must be a positive integer, received ${value}`);
  }
}

function isResponseFormat(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const type = (value as { type?: unknown }).type;
  return typeof type === 'string' && RESPONSE_FORMAT_TYPES.has(type);
}
