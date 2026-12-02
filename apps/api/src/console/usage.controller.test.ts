import { describe, expect, it } from 'vitest';
import { ConsoleUsageController } from './usage.controller';

const request = { user: { id: 'user_1' } } as never;

function controllerWith(rows: any[][]): ConsoleUsageController {
  let call = 0;
  const pool = {
    query: async () => ({ rows: rows[call++] ?? [] }),
  };
  return new ConsoleUsageController({ pool } as never);
}

describe('ConsoleUsageController', () => {
  it('maps recent usage and totals to usd strings', async () => {
    const controller = controllerWith([
      [
        {
          id: 'usage_1',
          request_id: 'req_1',
          model: 'mock/echo',
          provider: 'mock',
          prompt_tokens: 4,
          completion_tokens: 9,
          cost_micro: '13',
          price_micro: '15',
          created_at: new Date('2026-12-02T00:00:00Z'),
        },
      ],
      [{ requests: 1, cost_micro: '13', price_micro: '15' }],
    ]);

    const result = await controller.usage(request);
    expect(result.totals).toEqual({ requests: 1, costUsd: '0.000013', chargedUsd: '0.000015' });
    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({
      requestId: 'req_1',
      model: 'mock/echo',
      promptTokens: 4,
      completionTokens: 9,
      costUsd: '0.000013',
      chargedUsd: '0.000015',
    });
  });

  it('returns zero totals for a user with no usage', async () => {
    const controller = controllerWith([[], []]);
    const result = await controller.usage(request);
    expect(result.totals).toEqual({ requests: 0, costUsd: '0.000000', chargedUsd: '0.000000' });
    expect(result.data).toEqual([]);
  });
});
