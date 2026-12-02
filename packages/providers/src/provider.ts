import type { EmbeddingRequest, NormalizedEmbedding } from './embeddings';
import type {
  ChatCompletionRequest,
  NormalizedChunk,
  NormalizedCompletion,
  TokenUsage,
} from '@gateway/contracts';

export interface ProviderHealth {
  readonly providerId: string;
  readonly healthy: boolean;
  readonly checkedAt: string;
  readonly detail?: string;
}

/** Chat port (ISP): every provider implements this. */
export interface ChatPort {
  chat(request: ChatCompletionRequest, signal: AbortSignal): Promise<NormalizedCompletion>;
}

/** Streaming port (ISP): providers that cannot stream simply do not implement it. */
export interface StreamPort {
  streamChat(request: ChatCompletionRequest, signal: AbortSignal): AsyncIterable<NormalizedChunk>;
}

/** Health port (ISP): used by the routing/circuit-breaker layer. */
export interface ProviderHealthPort {
  health(): Promise<ProviderHealth>;
}

export interface LlmProvider extends ChatPort, StreamPort, ProviderHealthPort {
  readonly id: string;
  /**
   * True when the platform cannot derive this provider's prices itself, so billing must use a
   * `pricing_rules` entry rather than the adapter's estimate (ADR-0008).
   */
  readonly requiresPricing?: boolean;
  /** Whether this provider can serve a public model alias. */
  supports(modelId: string): boolean;
  /** Provider-side model id for a public alias (e.g. `openai/gpt-4o-mini` -> `gpt-4o-mini`). */
  mapModel(modelId: string): string;
  /**
   * Cost in micro-USD for a completed request, before platform margin.
   * Pricing must be deterministic for the same usage, so the ledger can be replayed.
   */
  estimateCostMicro(usage: TokenUsage, modelId: string): bigint;
  /**
   * Optional capability (ISP): only providers that can embed implement it. Routing filters on
   * presence, so a provider without it cannot serve `/v1/embeddings`.
   */
  embeddings?(
    request: EmbeddingRequest,
    signal: AbortSignal,
  ): Promise<NormalizedEmbedding>;
}
