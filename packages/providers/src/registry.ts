import { GatewayError } from '@gateway/contracts';
import type { LlmProvider } from './provider';

/**
 * Model-alias → provider resolution. Registration order is priority order,
 * which is what the router uses for failover in M2.
 */
export class ProviderRegistry {
  private readonly providers: LlmProvider[] = [];

  register(provider: LlmProvider): this {
    if (this.providers.some((existing) => existing.id === provider.id)) {
      throw new Error(`Provider already registered: ${provider.id}`);
    }
    this.providers.push(provider);
    return this;
  }

  get(id: string): LlmProvider | undefined {
    return this.providers.find((provider) => provider.id === id);
  }

  list(): readonly LlmProvider[] {
    return [...this.providers];
  }

  /** Public aliases and their provider, sorted for stable API output. */
  listModels(): { alias: string; providerId: string }[] {
    const rows: { alias: string; providerId: string }[] = [];
    for (const provider of this.providers) {
      const models = (provider as { models?: () => readonly string[] }).models;
      for (const alias of models?.call(provider) ?? []) {
        rows.push({ alias, providerId: provider.id });
      }
    }
    return rows.sort((a, b) => a.alias.localeCompare(b.alias));
  }

  resolve(modelId: string): LlmProvider {
    const provider = this.providers.find((candidate) => candidate.supports(modelId));
    if (!provider) {
      throw new GatewayError('model_not_allowed', `No provider serves model "${modelId}"`);
    }
    return provider;
  }

  /** Ordered candidates for an alias, used by failover. */
  candidates(modelId: string): readonly LlmProvider[] {
    return this.resolveAll(modelId);
  }

  resolveAll(modelId: string): readonly LlmProvider[] {
    return this.providers.filter((provider) => provider.supports(modelId));
  }
}
