import type { ChatCompletionRequest, NormalizedChunk } from '@gateway/contracts';
import { hasEmbeddings, type EmbeddingRequest, type NormalizedEmbedding } from './embeddings';
import type { LlmProvider, ProviderHealth } from './provider';

/**
 * Binds public aliases to an upstream provider. Routing decides on aliases; the wrapper
 * rewrites the request to the provider's own model id so nothing downstream needs a mapping
 * table (SRP + OCP: a new provider is a new inner implementation plus catalog rows).
 */
export class ConfiguredProvider implements LlmProvider {
  constructor(
    private readonly inner: LlmProvider,
    private readonly aliases: ReadonlyMap<string, string>,
    readonly id: string = inner.id,
    private readonly routePriority: ReadonlyMap<string, number> = new Map(),
  ) {
    if (hasEmbeddings(inner)) {
      this.embeddings = (request, signal) =>
        inner.embeddings({ ...request, model: this.mapModel(request.model) }, signal);
    }
  }

  /**
   * Forwarded only when the inner provider can embed. Presence is the capability signal, so an
   * unconditional stub would make every alias look embeddable.
   */
  readonly embeddings?: (
    request: EmbeddingRequest,
    signal: AbortSignal,
  ) => Promise<NormalizedEmbedding>;

  /** Lower value is tried first; falls back to a large number when unset. */
  priorityFor(alias: string): number {
    return this.routePriority.get(alias) ?? 100;
  }

  get requiresPricing(): boolean {
    return this.inner.requiresPricing ?? false;
  }

  get environment(): string | undefined {
    return (this.inner as { environment?: string }).environment;
  }

  supports(alias: string): boolean {
    return this.aliases.has(alias);
  }

  mapModel(alias: string): string {
    return this.aliases.get(alias) ?? alias;
  }

  models(): readonly string[] {
    return [...this.aliases.keys()];
  }

  chat(request: ChatCompletionRequest, signal: AbortSignal) {
    return this.inner.chat(
      { ...request, model: this.mapModel(request.model) } as ChatCompletionRequest,
      signal,
    );
  }

  streamChat(request: ChatCompletionRequest, signal: AbortSignal): AsyncIterable<NormalizedChunk> {
    return this.inner.streamChat(
      { ...request, model: this.mapModel(request.model) } as ChatCompletionRequest,
      signal,
    );
  }

  health(): Promise<ProviderHealth> {
    return this.inner.health();
  }

  estimateCostMicro(
    usage: Parameters<LlmProvider['estimateCostMicro']>[0],
    alias: string,
  ): bigint {
    return this.inner.estimateCostMicro(usage, this.mapModel(alias));
  }
}
