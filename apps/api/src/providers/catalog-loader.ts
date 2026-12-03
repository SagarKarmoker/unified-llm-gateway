import type { SqlClient } from '@gateway/ledger';
import {
  ConfiguredProvider,
  MockProvider,
  OpenAiCompatibleProvider,
  ProviderRegistry,
  type LlmProvider,
} from '@gateway/providers';

interface ProviderRow {
  id: string;
  adapter: string;
  base_url: string | null;
  credentials_env: string | null;
}

interface RouteRow {
  alias: string;
  provider_id: string;
  provider_model: string;
  priority: number;
}

/**
 * Builds the routing registry from the admin-managed catalog.
 *
 * `providers` + `models` rows are the source of truth; the mock adapter is the only one with
 * known prices, everything else must be priced through `pricing_rules` (ADR-0008).
 */
export class ProviderCatalogLoader {
  constructor(
    private readonly db: { pool: SqlClient },
    private readonly credentials: () => Record<string, string | undefined> = () => process.env,
    private readonly warn: (message: string, fields?: Record<string, unknown>) => void = () => undefined,
  ) {}

  async load(): Promise<ProviderRegistry> {
    const [providers, routes] = await Promise.all([
      this.db.pool.query(
        `SELECT id, adapter, base_url, credentials_env
           FROM providers WHERE enabled = true ORDER BY priority, id`,
      ),
      this.db.pool.query(
        `SELECT r.alias, r.provider_id, r.provider_model, r.priority
           FROM model_routes r
           JOIN models m ON m.id = r.alias
          WHERE r.enabled = true AND m.enabled = true
          ORDER BY r.priority, r.alias`,
      ),
    ]);

    const aliasesByProvider = new Map<string, Map<string, string>>();
    const prioritiesByProvider = new Map<string, Map<string, number>>();
    for (const row of routes.rows as RouteRow[]) {
      const aliases = aliasesByProvider.get(row.provider_id) ?? new Map<string, string>();
      aliases.set(row.alias, row.provider_model);
      aliasesByProvider.set(row.provider_id, aliases);

      const priorities = prioritiesByProvider.get(row.provider_id) ?? new Map<string, number>();
      priorities.set(row.alias, row.priority);
      prioritiesByProvider.set(row.provider_id, priorities);
    }

    const registry = new ProviderRegistry();
    for (const row of providers.rows as ProviderRow[]) {
      const aliases = aliasesByProvider.get(row.id);
      if (!aliases || aliases.size === 0) continue;

      const inner = this.instanceFor(row);
      if (!inner) continue;
      registry.register(
        new ConfiguredProvider(inner, aliases, row.id, prioritiesByProvider.get(row.id)),
      );
    }

    if (registry.list().length === 0) {
      // Keep a fresh database usable: the mock alias works without any configuration.
      this.warn('provider_catalog_empty', { fallback: 'mock/echo' });
      // Register through the wrapper so /v1/models and routing agree on the alias.
      registry.register(
        new ConfiguredProvider(new MockProvider(), new Map([['mock/echo', 'echo']]), 'mock'),
      );
    }

    return registry;
  }

  private instanceFor(row: ProviderRow): LlmProvider | null {
    switch (row.adapter) {
      case 'mock':
        return new MockProvider();
      case 'openai':
      case 'openai-compatible': {
        const env = this.credentials();
        const apiKey = row.credentials_env ? env[row.credentials_env] : undefined;
        if (!apiKey) {
          this.warn('provider_missing_credentials', { provider: row.id, env: row.credentials_env });
          return null;
        }
        return new OpenAiCompatibleProvider({
          id: row.id,
          baseUrl: row.base_url ?? 'https://api.openai.com/v1',
          apiKey,
          // Same env source as credentials, so `TOKEN_CHARS_PER_TOKEN_<ID>` overrides are testable.
          env,
        });
      }
      default:
        this.warn('provider_adapter_unknown', { provider: row.id, adapter: row.adapter });
        return null;
    }
  }
}

/** Mutable registry so admin changes apply without a restart. */
export class ProviderRegistryHolder {
  private registry = new ProviderRegistry();

  constructor(private readonly loader: ProviderCatalogLoader) {}

  async reload(): Promise<{ providers: number; models: number }> {
    this.registry = await this.loader.load();
    return this.summary();
  }

  summary(): { providers: number; models: number } {
    return { providers: this.registry.list().length, models: this.registry.listModels().length };
  }

  list(): readonly LlmProvider[] {
    return this.registry.list();
  }

  listModels(): { alias: string; providerId: string }[] {
    return this.registry.listModels() as { alias: string; providerId: string }[];
  }

  resolveAll(modelId: string): readonly LlmProvider[] {
    // Per-alias route priority decides failover order; provider priority is only the base order.
    return [...this.registry.resolveAll(modelId)].sort((a, b) => {
      const priorityA = (a as { priorityFor?: (alias: string) => number }).priorityFor?.(modelId) ?? 100;
      const priorityB = (b as { priorityFor?: (alias: string) => number }).priorityFor?.(modelId) ?? 100;
      return priorityA === priorityB ? a.id.localeCompare(b.id) : priorityA - priorityB;
    });
  }

  resolve(modelId: string): LlmProvider {
    return this.registry.resolve(modelId);
  }
}
