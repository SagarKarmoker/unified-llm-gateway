import type {
  ChatCompletionRequest,
  NormalizedChunk,
  NormalizedCompletion,
  TokenUsage,
} from '@gateway/contracts';
import type { LlmProvider, ProviderHealth } from './provider';

const ECHO_PREFIX = 'mock/';

/**
 * Deterministic provider used for local dev, CI and E2E. No network, no timers,
 * so token counts and costs are stable across runs.
 */
export class MockProvider implements LlmProvider {
  readonly id = 'mock';

  constructor(private readonly pricePerTokenMicro: bigint = 1n) {}

  supports(modelId: string): boolean {
    return modelId.startsWith(ECHO_PREFIX);
  }

  mapModel(modelId: string): string {
    return modelId.slice(ECHO_PREFIX.length);
  }

  async chat(request: ChatCompletionRequest, _signal?: AbortSignal): Promise<NormalizedCompletion> {
    const content = this.reply(request);
    const usage = this.usage(request, content);
    return {
      id: this.idFor(request),
      model: request.model,
      provider: this.id,
      content,
      finishReason: 'stop',
      usage,
    };
  }

  async *streamChat(
    request: ChatCompletionRequest,
    _signal?: AbortSignal,
  ): AsyncIterable<NormalizedChunk> {
    const id = this.idFor(request);
    const content = this.reply(request);
    const words = content.match(/\S+\s*/g) ?? [''];
    for (const word of words) {
      yield { id, delta: word, done: false };
    }
    yield {
      id,
      delta: '',
      done: true,
      finishReason: 'stop',
      usage: this.usage(request, content),
    };
  }

  async health(): Promise<ProviderHealth> {
    return { providerId: this.id, healthy: true, checkedAt: new Date().toISOString() };
  }

  estimateCostMicro(usage: TokenUsage, _modelId: string): bigint {
    return BigInt(usage.promptTokens + usage.completionTokens) * this.pricePerTokenMicro;
  }

  private reply(request: ChatCompletionRequest): string {
    const last = request.messages[request.messages.length - 1];
    return `mock response to: ${last?.content ?? ''}`;
  }

  private usage(request: ChatCompletionRequest, content: string): TokenUsage {
    const promptTokens = request.messages.reduce(
      (total, message) => total + this.countTokens(message.content),
      0,
    );
    return { promptTokens, completionTokens: this.countTokens(content) };
  }

  private countTokens(text: string): number {
    return Math.max(1, Math.ceil(text.trim().length / 4));
  }

  private idFor(request: ChatCompletionRequest): string {
    return `mockcmpl_${this.countTokens(JSON.stringify(request.messages))}`;
  }
}
