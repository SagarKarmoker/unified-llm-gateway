import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleUsageController } from './usage.controller';
import { DAILY_DEFAULT_DAYS, USAGE_DEFAULT_LIMIT } from './query';

const request = { user: { id: 'user_1' } } as never;

interface RecordedQuery {
  text: string;
  values: unknown[];
}

interface FakeRows {
  recent?: any[];
  totals?: any[];
  count?: any[];
  daily?: any[];
}

/** Routes by SQL shape instead of call order, so the tests assert on params, not sequencing. */
function pool(rows: FakeRows) {
  const calls: RecordedQuery[] = [];
  const query = async (text: string, values: unknown[] = []) => {
    calls.push({ text, values });
    if (text.includes('GROUP BY')) return { rows: rows.daily ?? [], rowCount: null };
    if (text.includes('AS total')) return { rows: rows.count ?? [], rowCount: null };
    if (text.includes('AS requests')) return { rows: rows.totals ?? [], rowCount: null };
    return { rows: rows.recent ?? [], rowCount: null };
  };
  return { pool: { query }, calls };
}

function build(rows: FakeRows = {}) {
  const fake = pool(rows);
  return { controller: new ConsoleUsageController(fake as never), calls: fake.calls };
}

const recentRow = {
  id: 'usage_1',
  request_id: 'req_1',
  model: 'mock/echo',
  provider: 'mock',
  prompt_tokens: 4,
  completion_tokens: 9,
  cost_micro: '13',
  price_micro: '15',
  created_at: new Date('2026-12-02T00:00:00Z'),
};

afterEach(() => {
  vi.useRealTimers();
});

describe('ConsoleUsageController.usage', () => {
  it('maps recent usage and totals to usd strings', async () => {
    const { controller } = build({ recent: [recentRow], totals: [{ requests: 1, cost_micro: '13', price_micro: '15' }], count: [{ total: 1 }] });

    const result = await controller.usage(request);
    expect(result.totals).toEqual({ requests: 1, costUsd: '0.000013', chargedUsd: '0.000015' });
    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({
      id: 'usage_1',
      requestId: 'req_1',
      model: 'mock/echo',
      promptTokens: 4,
      completionTokens: 9,
      costUsd: '0.000013',
      chargedUsd: '0.000015',
    });
    expect(result.page).toEqual({ limit: USAGE_DEFAULT_LIMIT, offset: 0, total: 1 });
  });

  it('returns zero totals for a user with no usage', async () => {
    const { controller } = build();
    const result = await controller.usage(request);
    expect(result.totals).toEqual({ requests: 0, costUsd: '0.000000', chargedUsd: '0.000000' });
    expect(result.data).toEqual([]);
    expect(result.page).toEqual({ limit: USAGE_DEFAULT_LIMIT, offset: 0, total: 0 });
  });

  it('does not expose columns the table carries but the console does not show', async () => {
    const { controller } = build({
      recent: [{ ...recentRow, raw_payload: { secret: 'ipn_secret' }, user_email: 'a@b.c' }],
      totals: [{ requests: 1, cost_micro: '13', price_micro: '15' }],
      count: [{ total: 1 }],
    });

    const result = await controller.usage(request);
    expect(Object.keys(result.data[0] ?? {}).sort()).toEqual([
      'chargedUsd',
      'completionTokens',
      'costUsd',
      'createdAt',
      'id',
      'model',
      'promptTokens',
      'provider',
      'requestId',
    ]);
  });

  it('scopes the page to the session user and parameterizes the window', async () => {
    const { controller, calls } = build();
    await controller.usage(request, '10', '20');

    const recent = calls[0];
    expect(recent?.text).toContain('WHERE user_id = $1');
    expect(recent?.text).toContain('LIMIT $2 OFFSET $3');
    expect(recent?.values).toEqual(['user_1', 10, 20]);
  });

  it('clamps limit to 1..100 and offset to >= 0', async () => {
    const high = build();
    await high.controller.usage(request, '5000', '-12');
    expect(high.calls[0]?.values).toEqual(['user_1', 100, 0]);

    const low = build();
    await low.controller.usage(request, '0', '7');
    expect(low.calls[0]?.values).toEqual(['user_1', 1, 7]);

    const garbage = build();
    await garbage.controller.usage(request, 'abc', 'null');
    expect(garbage.calls[0]?.values).toEqual(['user_1', USAGE_DEFAULT_LIMIT, 0]);
  });

  it('filters by an exact model alias and counts the filtered set', async () => {
    const { controller, calls } = build({ count: [{ total: 3 }] });
    const result = await controller.usage(request, '5', '0', '  mock/echo  ');

    expect(calls[0]?.text).toContain('AND model = $2');
    expect(calls[0]?.values).toEqual(['user_1', 'mock/echo', 5, 0]);
    expect(calls[2]?.text).toContain('AND model = $2');
    expect(calls[2]?.values).toEqual(['user_1', 'mock/echo']);
    expect(result.page.total).toBe(3);
    // Lifetime totals ignore the filter — they are the "all time" numbers on the page.
    expect(calls[1]?.values).toEqual(['user_1']);
  });

  it('ignores a blank model filter', async () => {
    const { controller, calls } = build();
    await controller.usage(request, undefined, undefined, '   ');
    expect(calls[0]?.text).not.toContain('AND model');
    expect(calls[0]?.values).toEqual(['user_1', USAGE_DEFAULT_LIMIT, 0]);
  });
});

describe('ConsoleUsageController.daily', () => {
  it('zero-fills the trailing window in UTC, newest day last', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T10:30:00Z'));
    const { controller, calls } = build({
      daily: [
        { day: '2026-12-02', requests: 2, price_micro: '2500' },
        { day: '2026-11-20', requests: 1, price_micro: '1000000' },
      ],
    });

    const result = await controller.daily(request);

    expect(calls[0]?.values).toEqual(['user_1', DAILY_DEFAULT_DAYS]);
    expect(result.data).toHaveLength(30);
    expect(result.data[0]).toEqual({ day: '2026-11-03', requests: 0, chargedUsd: '0.000000' });
    expect(result.data.at(-1)).toEqual({ day: '2026-12-02', requests: 2, chargedUsd: '0.002500' });
    expect(result.data.find((point) => point.day === '2026-11-20')).toEqual({
      day: '2026-11-20',
      requests: 1,
      chargedUsd: '1.000000',
    });
    expect(result.data.filter((point) => point.requests === 0)).toHaveLength(28);
  });

  it('clamps days to 1..90', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T00:00:00Z'));

    const wide = build();
    const wideResult = await wide.controller.daily(request, '500');
    expect(wide.calls[0]?.values).toEqual(['user_1', 90]);
    expect(wideResult.data).toHaveLength(90);

    const narrow = build();
    const narrowResult = await narrow.controller.daily(request, '0');
    expect(narrow.calls[0]?.values).toEqual(['user_1', 1]);
    expect(narrowResult.data).toEqual([{ day: '2026-12-02', requests: 0, chargedUsd: '0.000000' }]);

    const garbage = build();
    await garbage.controller.daily(request, 'soon');
    expect(garbage.calls[0]?.values).toEqual(['user_1', DAILY_DEFAULT_DAYS]);
  });

  it('drops rows outside the window instead of appending them', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T00:00:00Z'));
    const { controller } = build({
      daily: [
        { day: '2026-01-01', requests: 9, price_micro: '9000000' },
        { day: '2026-12-01', requests: 1, price_micro: '1' },
      ],
    });

    const result = await controller.daily(request, '2');
    expect(result.data).toEqual([
      { day: '2026-12-01', requests: 1, chargedUsd: '0.000001' },
      { day: '2026-12-02', requests: 0, chargedUsd: '0.000000' },
    ]);
  });
});
