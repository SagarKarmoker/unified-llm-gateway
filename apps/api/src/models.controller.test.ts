import { describe, expect, it } from 'vitest';
import { ModelsController } from './models.controller';
import type { ProviderRegistryHolder } from './providers/catalog-loader';

/** Minimal stand-in for the DB-backed holder: the controller only needs `listModels`. */
function fakeRegistry(models: { alias: string; providerId: string }[]): ProviderRegistryHolder {
  return { listModels: () => models } as unknown as ProviderRegistryHolder;
}

describe('ModelsController', () => {
  it('returns the OpenAI-compatible model list shape', () => {
    const controller = new ModelsController(
      fakeRegistry([
        { alias: 'mock/echo', providerId: 'mock' },
        { alias: 'openai/gpt-4o-mini', providerId: 'openai' },
      ]),
    );

    expect(controller.list()).toEqual({
      object: 'list',
      data: [
        { id: 'mock/echo', object: 'model', owned_by: 'mock' },
        { id: 'openai/gpt-4o-mini', object: 'model', owned_by: 'openai' },
      ],
    });
  });

  it('maps the alias to id and the provider id to owned_by', () => {
    const controller = new ModelsController(fakeRegistry([{ alias: 'anthropic/claude-3-haiku', providerId: 'anthropic' }]));

    const [card] = controller.list().data;
    expect(card).toEqual({ id: 'anthropic/claude-3-haiku', object: 'model', owned_by: 'anthropic' });
    // Literal type, not a loose string: the wire contract is `object: 'model'`.
    expect(card?.object).toBe('model');
  });

  it('returns an empty list when the catalog has no routes', () => {
    expect(new ModelsController(fakeRegistry([])).list()).toEqual({ object: 'list', data: [] });
  });

  it('preserves catalog ordering and duplicates no entries', () => {
    const models = [
      { alias: 'a/one', providerId: 'a' },
      { alias: 'b/two', providerId: 'b' },
      { alias: 'c/three', providerId: 'c' },
    ];
    const result = new ModelsController(fakeRegistry(models)).list();

    expect(result.data.map((card) => card.id)).toEqual(['a/one', 'b/two', 'c/three']);
    expect(new Set(result.data.map((card) => card.id)).size).toBe(3);
  });

  it('re-reads the holder on every call (reload picks up new models)', () => {
    let models = [{ alias: 'mock/echo', providerId: 'mock' }];
    const holder = { listModels: () => models } as unknown as ProviderRegistryHolder;
    const controller = new ModelsController(holder);

    expect(controller.list().data.map((card) => card.id)).toEqual(['mock/echo']);

    models = [
      { alias: 'mock/echo', providerId: 'mock' },
      { alias: 'mock/slow', providerId: 'mock' },
    ];
    expect(controller.list().data.map((card) => card.id)).toEqual(['mock/echo', 'mock/slow']);
  });
});
