import { afterEach, describe, expect, it } from 'vitest';
import { ProviderCatalogLoader } from './catalog-loader';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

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

describe('ProviderCatalogLoader OpenAI-compatible wiring', () => {
  const catalogDb = {
    pool: {
      query: async (sql: string) => {
        if (sql.includes('FROM providers')) {
          return {
            rows: [
              {
                id: 'alt',
                adapter: 'openai',
                base_url: 'https://alt.example/v1',
                credentials_env: 'ALT_API_KEY',
              },
            ],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM model_routes')) {
          return {
            rows: [
              {
                alias: 'alt/model',
                provider_id: 'alt',
                provider_model: 'upstream-model',
                priority: 1,
              },
            ],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      },
    },
  };

  it('maps aliases and forwards the credential env as the token-override source', async () => {
    let seenModel: unknown;
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      seenModel = (JSON.parse(String(init.body)) as { model?: unknown }).model;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '🙂🙂🙂🙂' }, finish_reason: 'stop' }],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const loader = new ProviderCatalogLoader(catalogDb as never, () => ({
      ALT_API_KEY: 'secret',
      TOKEN_CHARS_PER_TOKEN_ALT: '2',
    }));

    const registry = await loader.load();
    expect(registry.listModels()).toEqual([{ alias: 'alt/model', providerId: 'alt' }]);

    const completion = await registry
      .resolve('alt/model')
      .chat(
        { model: 'alt/model', messages: [{ role: 'user', content: '12345678' }], stream: false },
        new AbortController().signal,
      );

    expect(seenModel).toBe('upstream-model');
    // 8 prompt code points / 2 = 4; 4 emoji / 2 = 2 (provider omitted usage).
    expect(completion.usage).toEqual({ promptTokens: 4, completionTokens: 2 });
  });

  it('skips a provider whose credential env var is unset', async () => {
    const warnings: { message: string; fields?: Record<string, unknown> }[] = [];
    const loader = new ProviderCatalogLoader(
      catalogDb as never,
      () => ({}),
      (message, fields) => warnings.push({ message, fields }),
    );

    const registry = await loader.load();
    // The skipped provider leaves the catalog empty, so the mock fallback keeps the api usable.
    expect(registry.list().map((provider) => provider.id)).toEqual(['mock']);
    expect(warnings).toContainEqual({
      message: 'provider_missing_credentials',
      fields: { provider: 'alt', env: 'ALT_API_KEY' },
    });
  });
});
