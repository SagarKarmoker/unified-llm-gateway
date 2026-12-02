/**
 * Embeddings contract (docs/05-design.md §4).
 *
 * Kept in its own module so `LlmProvider` stays exactly what it was: only providers that can
 * embed implement this port, and the gateway probes for it structurally. A provider without it
 * simply cannot serve `/v1/embeddings`.
 */
export interface EmbeddingRequest {
  readonly model: string;
  /** Input texts, already normalized to an array so adapters never branch on the wire shape. */
  readonly input: readonly string[];
}

export interface EmbeddingUsage {
  /** Embeddings have no completion side, so prompt tokens are the whole bill. */
  readonly promptTokens: number;
}

export interface NormalizedEmbedding {
  readonly model: string;
  readonly provider: string;
  /** One vector per input text, in request order. */
  readonly embeddings: readonly (readonly number[])[];
  readonly usage: EmbeddingUsage;
}

/** ISP: providers that can embed opt in by implementing this port. */
export interface EmbeddingsPort {
  embeddings(request: EmbeddingRequest, signal: AbortSignal): Promise<NormalizedEmbedding>;
}

/** Structural capability probe: used instead of `instanceof` so adapters stay decoupled. */
export function hasEmbeddings<T extends object>(candidate: T): candidate is T & EmbeddingsPort {
  return typeof (candidate as Partial<EmbeddingsPort>).embeddings === 'function';
}
