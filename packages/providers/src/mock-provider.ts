import type {
  ChatCompletionRequest,
  NormalizedChunk,
  NormalizedCompletion,
  TokenUsage,
} from '@gateway/contracts';
import type { EmbeddingRequest, EmbeddingsPort, NormalizedEmbedding } from './embeddings';
import type { LlmProvider, ProviderHealth } from './provider';
import {
  estimateEmbeddingInputTokens,
  estimateMessagesTokens,
  estimateTokens,
  type TokenEstimateOptions,
} from './token-estimate';

const ECHO_PREFIX = 'mock/';
/** Small enough to eyeball, big enough to keep vectors distinguishable. */
export const MOCK_EMBEDDING_DIMENSIONS = 8;

/**
 * Deterministic provider used for local dev, CI and E2E. No network, no timers,
 * so token counts and costs are stable across runs.
 */
export class MockProvider implements LlmProvider, EmbeddingsPort {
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

  /**
   * Deterministic vectors: the same text always yields the same 8 numbers, so local dev, CI and
   * E2E can assert on them. Values are L2-normalized like a real embedding, but derived only from
   * a character hash — no network, no model, no randomness.
   */
  async embeddings(
    request: EmbeddingRequest,
    _signal?: AbortSignal,
  ): Promise<NormalizedEmbedding> {
    return {
      model: request.model,
      provider: this.id,
      embeddings: request.input.map((text) => embeddingFor(text)),
      usage: {
        promptTokens: estimateEmbeddingInputTokens(request.input, this.estimateOptions),
      },
    };
  }

  async health(): Promise<ProviderHealth> {
    return { providerId: this.id, healthy: true, checkedAt: new Date().toISOString() };
  }

  estimateCostMicro(usage: TokenUsage, _modelId: string): bigint {
    return BigInt(usage.promptTokens + usage.completionTokens) * this.pricePerTokenMicro;
  }

  private get estimateOptions(): TokenEstimateOptions {
    return { providerId: this.id };
  }

  private reply(request: ChatCompletionRequest): string {
    const last = request.messages[request.messages.length - 1];
    return `mock response to: ${last?.content ?? ''}`;
  }

  private usage(request: ChatCompletionRequest, content: string): TokenUsage {
    return {
      promptTokens: estimateMessagesTokens(request.messages, this.estimateOptions),
      completionTokens: this.countTokens(content),
    };
  }

  private countTokens(text: string): number {
    return estimateTokens(text, this.estimateOptions);
  }

  private idFor(request: ChatCompletionRequest): string {
    return `mockcmpl_${estimateTokens(JSON.stringify(request.messages), this.estimateOptions)}`;
  }
}

/** Char-hash → L2-normalized vector. Empty text maps to the zero vector, deterministically. */
function embeddingFor(text: string): readonly number[] {
  const buckets = new Array<number>(MOCK_EMBEDDING_DIMENSIONS).fill(0);
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    const bucket = (code + index) % MOCK_EMBEDDING_DIMENSIONS;
    buckets[bucket] = (buckets[bucket] ?? 0) + ((code % 31) + 1);
  }
  const magnitude = Math.sqrt(buckets.reduce((total, value) => total + value * value, 0));
  if (magnitude === 0) return buckets.map(() => 0);
  return buckets.map((value) => Math.round((value / magnitude) * 1e6) / 1e6);
}
