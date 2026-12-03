import type { RateLimitDecision, RateLimitPolicy } from '@gateway/ratelimit';

/**
 * Standard + burst rate-limit headers (TD-9).
 *
 * The limiter is a single token bucket: `burst` is the bucket size and `perMinute` the refill
 * rate, which is the sustained quota. The bucket's deficit is the only per-bucket state available
 * without a second Redis round trip, so the sustained numbers are derived from it:
 *
 * - `RateLimit-Limit`      sustained quota per minute (`perMinute`)
 * - `RateLimit-Remaining`  sustained budget left, clamped at 0
 * - `RateLimit-Reset`      seconds until the bucket refills (denied: until the next token)
 * - `X-RateLimit-Burst-*`  the raw bucket, kept for the smoke/load scripts
 *
 * A true rolling-window remaining count needs the limiter to expose per-window state
 * (`packages/ratelimit` is outside this lane); until then this mapping is documented and pinned by
 * `rate-limit.guard.test.ts`.
 */
export interface RateLimitHeaders {
  readonly sustainedRemaining: number;
  readonly resetSeconds: number;
}

export function rateLimitSummary(
  policy: RateLimitPolicy,
  decision: RateLimitDecision,
): RateLimitHeaders {
  // Tokens spent since the bucket was last full.
  const spent = Math.max(0, policy.burst - decision.remaining);
  const sustainedRemaining = Math.max(0, policy.perMinute - spent);
  // Time until the bucket is full again; when denied, until the first token comes back, which is
  // the same number `Retry-After` reports.
  const refillPerMs = policy.perMinute / 60_000;
  const refillMs = refillPerMs > 0 ? Math.ceil(spent / refillPerMs) : 0;
  const resetMs = decision.allowed ? refillMs : decision.retryAfterMs;
  return {
    sustainedRemaining,
    resetSeconds: resetMs <= 0 ? 0 : Math.max(1, Math.ceil(resetMs / 1_000)),
  };
}

export function rateLimitHeaderValues(
  policy: RateLimitPolicy,
  decision: RateLimitDecision,
): Record<string, string> {
  const { sustainedRemaining, resetSeconds } = rateLimitSummary(policy, decision);
  return {
    'ratelimit-limit': String(policy.perMinute),
    'ratelimit-remaining': String(sustainedRemaining),
    'ratelimit-reset': String(resetSeconds),
    'x-ratelimit-burst-limit': String(policy.burst),
    'x-ratelimit-burst-remaining': String(decision.remaining),
    // Deprecated aliases kept for the tuning runbook and existing dashboards; they now report
    // the sustained values instead of the burst, which is what TD-9 was about.
    'x-ratelimit-limit': String(policy.perMinute),
    'x-ratelimit-remaining': String(sustainedRemaining),
  };
}

/** Express responses and test doubles both satisfy this. */
export interface HeaderWriter {
  setHeader(name: string, value: string): void;
}

export function setRateLimitHeaders(
  response: HeaderWriter,
  policy: RateLimitPolicy,
  decision: RateLimitDecision,
): void {
  for (const [name, value] of Object.entries(rateLimitHeaderValues(policy, decision))) {
    response.setHeader(name, value);
  }
}
