import { GatewayError } from '@gateway/contracts';

/** TD-31: how old a signed IPN event may be before it is treated as a replay attempt. */
export const DEFAULT_IPN_MAX_AGE_SECONDS = 3_600;

/**
 * Parses a provider timestamp. NowPayments sends ISO 8601 strings; epoch numbers are accepted too
 * (seconds or milliseconds, distinguished by magnitude) so an upstream format change cannot
 * silently disable the replay window.
 */
export function parseIpnTimestamp(value: unknown): Date | undefined {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return undefined;
    return new Date(value < 1e12 ? value * 1_000 : value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (/^\d+(\.\d+)?$/.test(trimmed)) return parseIpnTimestamp(Number(trimmed));
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? undefined : new Date(parsed);
  }
  return undefined;
}

/**
 * Newest timestamp on the event: `updated_at` wins over `created_at`.
 *
 * They mean different things — an invoice created an hour ago can legitimately finish now — so
 * taking the newest is what keeps a slow payment inside the window while still rejecting an old
 * event re-signed with a new status.
 */
export function ipnEventTimestamp(raw: unknown): Date | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const record = raw as Record<string, unknown>;
  const candidates = [record['updated_at'], record['created_at']]
    .map(parseIpnTimestamp)
    .filter((value): value is Date => value !== undefined);
  if (candidates.length === 0) return undefined;
  return candidates.reduce((newest, value) => (value > newest ? value : newest));
}

/**
 * Rejects a signed but stale event before anything is credited.
 *
 * `maxAgeSeconds <= 0` disables the check; an event without a parseable timestamp is accepted —
 * provider compatibility outranks the window, and the unique event id remains the replay gate.
 */
export function assertIpnReplayWindow(
  raw: unknown,
  maxAgeSeconds: number = DEFAULT_IPN_MAX_AGE_SECONDS,
  now: number = Date.now(),
): void {
  if (!Number.isFinite(maxAgeSeconds) || maxAgeSeconds <= 0) return;
  const timestamp = ipnEventTimestamp(raw);
  if (!timestamp) return;

  const ageSeconds = Math.floor((now - timestamp.getTime()) / 1_000);
  if (ageSeconds <= maxAgeSeconds) return; // future timestamps (clock skew) are not replays

  throw new GatewayError(
    'invalid_request',
    `IPN event is outside the replay window: ${ageSeconds}s old, limit ${maxAgeSeconds}s`,
    { ageSeconds, maxAgeSeconds, eventTimestamp: timestamp.toISOString() },
  );
}
