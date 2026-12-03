import { describe, expect, it } from 'vitest';
import { pricePer1M, PublicModelsController } from './public-models.controller';

function controllerWith(rows: unknown[]): PublicModelsController {
  return new PublicModelsController({ pool: { query: async () => ({ rows, rowCount: rows.length }) } } as never);
}

describe('pricePer1M', () => {
  it('converts micro-USD per 1k to USD per 1M with margin', () => {
    // 1000 micro per 1k = 1000 micro per 1k -> USD per 1M = 1.000000 * 1.10
    expect(pricePer1M('1000', 1000)).toBe('1.100000');
    expect(pricePer1M('0', 5000)).toBe('0.000000');
    expect(pricePer1M(null, 1000)).toBeNull();
  });
});

describe('PublicModelsController', () => {
  it('dedupes aliases and keeps the highest-priority provider', async () => {
    const controller = controllerWith([
      { alias: 'mock/echo', context_window: 8192, provider_id: 'mock', provider_name: 'Mock', margin_bps: 1000, cost_prompt_micro_per_1k: '1000', cost_completion_micro_per_1k: '2000' },
      { alias: 'mock/echo', context_window: 8192, provider_id: 'backup', provider_name: 'Backup', margin_bps: 1000, cost_prompt_micro_per_1k: '1000', cost_completion_micro_per_1k: '2000' },
    ]);
    const result = await controller.list();
    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({ id: 'mock/echo', provider: { id: 'mock' }, routes: 2 });
  });

  it('returns null pricing when no rule exists', async () => {
    const controller = controllerWith([
      { alias: 'x/one', context_window: null, provider_id: 'p', provider_name: 'P', margin_bps: null, cost_prompt_micro_per_1k: null, cost_completion_micro_per_1k: null },
    ]);
    const result = await controller.list();
    expect(result.data[0]?.pricing).toBeNull();
  });

  it('formats list prices', async () => {
    const controller = controllerWith([
      { alias: 'x/two', context_window: 128000, provider_id: 'p', provider_name: 'P', margin_bps: 2000, cost_prompt_micro_per_1k: '500', cost_completion_micro_per_1k: '1500' },
    ]);
    const result = await controller.list();
    expect(result.data[0]?.pricing).toMatchObject({
      marginBps: 2000,
      promptUsdPer1M: '0.600000',
      completionUsdPer1M: '1.800000',
    });
  });
});
