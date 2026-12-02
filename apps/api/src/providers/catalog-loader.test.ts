import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { ProviderCatalogLoader, ProviderRegistryHolder } from './catalog-loader';

loadDotenv({ path: ['.env', '../../.env'] });

const url = process.env.DATABASE_URL;

if (!url) {
  describe.skip('ProviderCatalogLoader (DATABASE_URL not set)', () => {
    it('skipped', () => {});
  });
} else {
  const pool = new Pool({ connectionString: url, max: 5 });
  const createdProviders: string[] = [];

  async function createProvider(input: {
    adapter: string;
    priority?: number;
    enabled?: boolean;
    credentialsEnv?: string;
    baseUrl?: string;
  }): Promise<string> {
    const id = `cat_${randomUUID().slice(0, 8)}`;
    createdProviders.push(id);
    await pool.query(
      `INSERT INTO providers (id, name, adapter, base_url, credentials_env, priority, enabled)
       VALUES ($1, 'Catalog Test', $2, $3, $4, $5, $6)`,
      [id, input.adapter, input.baseUrl ?? null, input.credentialsEnv ?? null, input.priority ?? 100, input.enabled ?? true],
    );
    return id;
  }

  async function createModel(
    providerId: string,
    alias: string,
    upstream: string,
    enabled = true,
    priority = 100,
  ) {
    await pool.query(`INSERT INTO models (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`, [alias]);
    await pool.query(
      `INSERT INTO model_routes (alias, provider_id, provider_model, priority, enabled)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (alias, provider_id) DO UPDATE SET priority = EXCLUDED.priority`,
      [alias, providerId, upstream, priority, enabled],
    );
  }

  afterAll(async () => {
    if (createdProviders.length) {
      await pool.query(`DELETE FROM providers WHERE id = ANY($1::text[])`, [createdProviders]);
    }
    await pool.end();
  });

  describe('ProviderCatalogLoader', () => {
    it('builds aliases from the database and maps to the upstream model id', async () => {
      const providerId = await createProvider({ adapter: 'mock', priority: 10 });
      const alias = `cat/${randomUUID().slice(0, 8)}`;
      await createModel(providerId, alias, 'echo');

      const loader = new ProviderCatalogLoader({ pool }, () => ({}));
      const registry = await loader.load();

      const resolved = registry.resolve(alias);
      expect(resolved.id).toBe(providerId);
      expect(resolved.mapModel(alias)).toBe('echo');
      expect(registry.listModels().find((model) => model.alias === alias)?.providerId).toBe(providerId);
    });

    it('skips disabled providers and disabled models', async () => {
      const disabledProvider = await createProvider({ adapter: 'mock', enabled: false });
      const hiddenAlias = `cat/hidden-${randomUUID().slice(0, 6)}`;
      await createModel(disabledProvider, hiddenAlias, 'echo');

      const providerId = await createProvider({ adapter: 'mock', enabled: true });
      const disabledModelAlias = `cat/off-${randomUUID().slice(0, 6)}`;
      await createModel(providerId, disabledModelAlias, 'echo', false);

      const loader = new ProviderCatalogLoader({ pool }, () => ({}));
      const registry = await loader.load();

      const aliases = registry.listModels().map((model) => model.alias);
      expect(aliases).not.toContain(hiddenAlias);
      expect(aliases).not.toContain(disabledModelAlias);
    });

    it('orders failover by route priority, not provider priority', async () => {
      // Provider priority says `first` should win; the route table says otherwise.
      const first = await createProvider({ adapter: 'mock', priority: 1 });
      const second = await createProvider({ adapter: 'mock', priority: 2 });
      const alias = `cat/priority-${randomUUID().slice(0, 6)}`;
      await createModel(first, alias, 'echo', true, 500);
      await createModel(second, alias, 'echo', true, 1);

      const holder = new ProviderRegistryHolder(
        new ProviderCatalogLoader({ pool }, () => ({})),
      );
      await holder.reload();
      expect(holder.resolveAll(alias).map((provider) => provider.id)).toEqual([second, first]);
    });

    it('skips an openai provider when its credential env var is missing', async () => {
      const providerId = await createProvider({
        adapter: 'openai',
        credentialsEnv: 'CATALOG_TEST_MISSING_KEY',
      });
      const alias = `cat/keyless-${randomUUID().slice(0, 6)}`;
      await createModel(providerId, alias, 'gpt-4o-mini');

      const warnings: string[] = [];
      const loader = new ProviderCatalogLoader({ pool }, () => ({}), (message) => warnings.push(message));
      const registry = await loader.load();

      expect(registry.listModels().map((model) => model.alias)).not.toContain(alias);
      expect(warnings).toContain('provider_missing_credentials');
    });

    it('loads an openai provider when the credential exists and requires pricing', async () => {
      const providerId = await createProvider({
        adapter: 'openai',
        credentialsEnv: 'CATALOG_TEST_KEY',
        baseUrl: 'https://example.invalid/v1',
      });
      const alias = `cat/live-${randomUUID().slice(0, 6)}`;
      await createModel(providerId, alias, 'gpt-4o-mini');

      const loader = new ProviderCatalogLoader({ pool }, () => ({ CATALOG_TEST_KEY: 'test-key' }));
      const registry = await loader.load();
      const provider = registry.resolve(alias);
      expect(provider.requiresPricing).toBe(true);
    });

    it('reloads through the holder', async () => {
      const providerId = await createProvider({ adapter: 'mock' });
      const alias = `cat/reload-${randomUUID().slice(0, 6)}`;
      await createModel(providerId, alias, 'echo');

      const holder = new ProviderRegistryHolder(new ProviderCatalogLoader({ pool }, () => ({})));
      const summary = await holder.reload();
      expect(summary.providers).toBeGreaterThan(0);
      expect(holder.listModels().some((model) => model.alias === alias)).toBe(true);
    });
  });
}
