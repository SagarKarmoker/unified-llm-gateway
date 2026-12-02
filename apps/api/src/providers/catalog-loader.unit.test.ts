import { describe, expect, it } from 'vitest';
import { ProviderCatalogLoader } from './catalog-loader';

describe('ProviderCatalogLoader fallback', () => {
  it('registers mock/echo through the alias wrapper on an empty catalog', async () => {
    const emptyDb = {
      pool: { query: async () => ({ rows: [], rowCount: 0 }) },
    };
    const warnings: string[] = [];
    const loader = new ProviderCatalogLoader(
      emptyDb as never,
      () => ({}),
      (message) => warnings.push(message),
    );

    const registry = await loader.load();
    expect(warnings).toContain('provider_catalog_empty');
    expect(registry.listModels()).toEqual([{ alias: 'mock/echo', providerId: 'mock' }]);
    expect(registry.resolve('mock/echo').id).toBe('mock');
  });
});
