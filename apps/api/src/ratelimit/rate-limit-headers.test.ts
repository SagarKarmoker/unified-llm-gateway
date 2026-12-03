import { describe, expect, it } from 'vitest';
import type { RateLimitDecision, RateLimitPolicy } from '@gateway/ratelimit';
import { rateLimitHeaderValues, rateLimitSummary } from './rate-limit-headers';

const policy: RateLimitPolicy = { burst: 20, perMinute: 120 };

function decision(patch: Partial<RateLimitDecision>): RateLimitDecision {
  return { allowed: true, remaining: 20, retryAfterMs: 0, limit: 20, ...patch };
}

describe('rateLimitSummary (TD-9)', () => {
  it('reports the full sustained quota for an untouched bucket', () => {
    expect(rateLimitSummary(policy, decision({ remaining: 20 }))).toEqual({
      sustainedRemaining: 120,
      resetSeconds: 0,
    });
  });

  it('charges spent burst tokens against the sustained budget', () => {
    const summary = rateLimitSummary(policy, decision({ remaining: 17 }));
    expect(summary.sustainedRemaining).toBe(117);
    // 3 tokens at 2 tokens/second = 1.5 s until the bucket is full again.
    expect(summary.resetSeconds).toBe(2);
  });

  it('clamps the sustained remaining at zero when the bucket is drained', () => {
    const small: RateLimitPolicy = { burst: 100, perMinute: 40 };
    expect(rateLimitSummary(small, decision({ remaining: 0 })).sustainedRemaining).toBe(0);
  });

  it('counts an overshoot as spent tokens instead of going negative', () => {
    // -5 tokens means 25 were spent; the sustained budget still has 95 left.
    expect(rateLimitSummary(policy, decision({ remaining: -5 })).sustainedRemaining).toBe(95);
  });

  it('uses the retry-after horizon when the request is denied', () => {
    const summary = rateLimitSummary(
      policy,
      decision({ allowed: false, remaining: 0, retryAfterMs: 2_500 }),
    );
    expect(summary).toEqual({ sustainedRemaining: 100, resetSeconds: 3 });
  });

  it('handles a zero-minute policy without dividing by zero', () => {
    expect(rateLimitSummary({ burst: 5, perMinute: 0 }, decision({ remaining: 2 }))).toEqual({
      sustainedRemaining: 0,
      resetSeconds: 0,
    });
  });
});

describe('rateLimitHeaderValues', () => {
  it('emits sustained standard headers and burst extension headers', () => {
    const values = rateLimitHeaderValues(policy, decision({ remaining: 8 }));
    expect(values).toMatchObject({
      'ratelimit-limit': '120',
      'ratelimit-remaining': '108',
      'ratelimit-reset': '6',
      'x-ratelimit-burst-limit': '20',
      'x-ratelimit-burst-remaining': '8',
    });
  });

  it('keeps the deprecated aliases pointing at the sustained values', () => {
    const values = rateLimitHeaderValues(policy, decision({ remaining: 8 }));
    expect(values['x-ratelimit-limit']).toBe(values['ratelimit-limit']);
    expect(values['x-ratelimit-remaining']).toBe(values['ratelimit-remaining']);
  });
});
