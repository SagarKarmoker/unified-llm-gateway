import { describe, expect, it } from 'vitest';
import {
  assertIpnReplayWindow,
  DEFAULT_IPN_MAX_AGE_SECONDS,
  ipnEventTimestamp,
  parseIpnTimestamp,
} from './replay-window';

/** Fixed clock so the window arithmetic is exact. */
const now = Date.parse('2026-12-02T12:00:00.000Z');
const secondsAgo = (seconds: number) => new Date(now - seconds * 1_000).toISOString();

describe('parseIpnTimestamp', () => {
  it('parses ISO strings', () => {
    expect(parseIpnTimestamp('2026-12-02T11:00:00.000Z')?.toISOString()).toBe(
      '2026-12-02T11:00:00.000Z',
    );
  });

  it('accepts epoch seconds and milliseconds', () => {
    expect(parseIpnTimestamp(1_765_000_000)?.getTime()).toBe(1_765_000_000_000);
    expect(parseIpnTimestamp('1765000000')?.getTime()).toBe(1_765_000_000_000);
    expect(parseIpnTimestamp(1_765_000_000_000)?.getTime()).toBe(1_765_000_000_000);
  });

  it('ignores missing, blank and unparseable values', () => {
    for (const value of [undefined, null, '', '   ', 'not-a-date', 0, -5, Number.NaN, {}, []]) {
      expect(parseIpnTimestamp(value)).toBeUndefined();
    }
  });
});

describe('ipnEventTimestamp', () => {
  it('prefers the newest of created_at and updated_at', () => {
    const timestamp = ipnEventTimestamp({
      created_at: secondsAgo(7_200),
      updated_at: secondsAgo(60),
    });
    expect(timestamp?.toISOString()).toBe(secondsAgo(60));
  });

  it('falls back to created_at when updated_at is absent', () => {
    expect(ipnEventTimestamp({ created_at: secondsAgo(120) })?.toISOString()).toBe(secondsAgo(120));
  });

  it('returns undefined for a payload without timestamps', () => {
    expect(ipnEventTimestamp({ payment_id: 1, payment_status: 'finished' })).toBeUndefined();
    expect(ipnEventTimestamp(undefined)).toBeUndefined();
    expect(ipnEventTimestamp('not-an-object')).toBeUndefined();
  });
});

describe('assertIpnReplayWindow (TD-31)', () => {
  it('accepts an event inside the window', () => {
    expect(() =>
      assertIpnReplayWindow({ updated_at: secondsAgo(30) }, DEFAULT_IPN_MAX_AGE_SECONDS, now),
    ).not.toThrow();
  });

  it('accepts an event exactly at the boundary', () => {
    expect(() =>
      assertIpnReplayWindow({ updated_at: secondsAgo(3_600) }, DEFAULT_IPN_MAX_AGE_SECONDS, now),
    ).not.toThrow();
  });

  it('rejects a stale event with a clear, machine-readable error', () => {
    expect(() =>
      assertIpnReplayWindow(
        { created_at: secondsAgo(7_200), updated_at: secondsAgo(7_200) },
        3_600,
        now,
      ),
    ).toThrowError(/replay window/);

    let failure: unknown;
    try {
      assertIpnReplayWindow({ created_at: secondsAgo(7_200) }, 3_600, now);
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({
      code: 'invalid_request',
      httpStatus: 400,
      details: { ageSeconds: 7_200, maxAgeSeconds: 3_600 },
    });
  });

  it('accepts a missing timestamp (provider compatibility)', () => {
    expect(() => assertIpnReplayWindow({ payment_id: 1 }, 3_600, now)).not.toThrow();
  });

  it('is disabled by 0 (and by a non-finite value)', () => {
    const stale = { created_at: secondsAgo(86_400 * 365) };
    expect(() => assertIpnReplayWindow(stale, 0, now)).not.toThrow();
    expect(() => assertIpnReplayWindow(stale, Number.NaN, now)).not.toThrow();
  });

  it('does not reject a future timestamp (clock skew is not a replay)', () => {
    expect(() =>
      assertIpnReplayWindow({ updated_at: secondsAgo(-120) }, 3_600, now),
    ).not.toThrow();
  });
});
