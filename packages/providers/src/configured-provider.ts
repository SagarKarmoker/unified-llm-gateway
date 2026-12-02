import type { ChatCompletionRequest, NormalizedChunk } from '@gateway/contracts';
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
  ) {}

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
