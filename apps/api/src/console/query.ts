import { microToUsd } from '@gateway/contracts';

/**
 * Query parsing for the console usage endpoints. Kept as plain functions so the clamps and the
 * day bucketing are unit-testable without a Nest container or a database.
 */

export const USAGE_DEFAULT_LIMIT = 20;
export const USAGE_MAX_LIMIT = 100;
export const DAILY_DEFAULT_DAYS = 30;
export const DAILY_MAX_DAYS = 90;

export interface Paging {
  readonly limit: number;
  readonly offset: number;
}

/** `undefined`, `''` and garbage fall back; anything numeric is clamped into `[min, max]`. */
export function clampInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function parsePaging(limit?: string, offset?: string): Paging {
  return {
    limit: clampInt(limit, USAGE_DEFAULT_LIMIT, 1, USAGE_MAX_LIMIT),
    offset: clampInt(offset, 0, 0, Number.MAX_SAFE_INTEGER),
  };
}

/**
 * Postgres hands `numeric` back as a string and a `SUM()` may carry a scale; truncating keeps
 * micro-USD exact without going through a float.
 */
export function toMicro(value: unknown): bigint {
  const raw = String(value ?? '0').trim();
  const whole = raw.split('.')[0];
  return BigInt(whole && whole !== '' ? whole : '0');
}

export interface DailyRow {
  readonly day: string;
  readonly requests: number | string;
  readonly price_micro: string | number;
}

export interface DailyPoint {
  readonly day: string;
  readonly requests: number;
  readonly chargedUsd: string;
}

const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` in UTC — matches the SQL bucketing in the controller. */
export function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Turns the grouped SQL rows into an ordered series ending today (UTC), inserting zero rows for
 * days the user sent no traffic. Rows outside the window are dropped: the SQL already bounded them.
 */
export function zeroFillDays(rows: readonly DailyRow[], days: number, now: Date = new Date()): DailyPoint[] {
  const byDay = new Map(rows.map((row) => [row.day, row]));
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const series: DailyPoint[] = [];

  for (let back = days - 1; back >= 0; back -= 1) {
    const day = utcDayKey(new Date(todayUtc - back * DAY_MS));
    const row = byDay.get(day);
    series.push({
      day,
      requests: row ? Number(row.requests) : 0,
      chargedUsd: microToUsd(row ? toMicro(row.price_micro) : 0n),
    });
  }

  return series;
}
