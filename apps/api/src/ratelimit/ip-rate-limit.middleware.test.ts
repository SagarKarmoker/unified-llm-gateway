import { describe, expect, it, vi } from 'vitest';
import { InMemoryTokenBucket, type RateLimitDecision, type RateLimitPolicy } from '@gateway/ratelimit';
import type { NextFunction, Request, Response } from 'express';
import { clientIpKey, ipRateLimit, isLoopback, type IpRateLimitPolicy } from './ip-rate-limit.middleware';

/** Clock starts at 0 in InMemoryTokenBucket, so refill is deterministic in tests. */
const allowed: RateLimitDecision = { allowed: true, remaining: 9, retryAfterMs: 0, limit: 10 };
const denied: RateLimitDecision = {
  allowed: false,
  remaining: 0,
  retryAfterMs: 2_500,
  limit: 10,
};

interface FakeRequestOptions {
  readonly headers?: Record<string, string | string[]>;
  readonly remoteAddress?: string;
}

function fakeRequest(options: FakeRequestOptions = {}): Request {
  return {
    headers: options.headers ?? {},
    socket: { remoteAddress: options.remoteAddress },
  } as unknown as Request;
}

function fakeResponse() {
  const state = {
    headers: {} as Record<string, string>,
    statusCode: 200,
    body: undefined as unknown,
  };
  const response = {
    setHeader: (name: string, value: string) => {
      state.headers[name.toLowerCase()] = String(value);
    },
    status: (code: number) => {
      state.statusCode = code;
      return response;
    },
    json: (payload: unknown) => {
      state.body = payload;
      return response;
    },
  };
  return { state, response: response as unknown as Response };
}

/** Records the bucket keys the middleware asks for, while delegating the decision. */
function recordingLimiter(decide: (key: string) => RateLimitDecision) {
  const calls: { key: string; cost: number; policy: RateLimitPolicy }[] = [];
  return {
    calls,
    limiter: {
      consume: async (key: string, cost: number, policy: RateLimitPolicy) => {
        calls.push({ key, cost, policy });
        return decide(key);
      },
    },
  };
}

const policySource = async (): Promise<IpRateLimitPolicy> => ({
  rateLimitIpBurst: 10,
  rateLimitIpPerMinute: 60,
});

const keyOf = (options: FakeRequestOptions = {}) => clientIpKey(fakeRequest(options));

describe('clientIpKey', () => {
  it('prefers cf-connecting-ip over everything else', () => {
    expect(
      keyOf({
        headers: { 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.1' },
        remoteAddress: '10.0.0.5',
      }),
    ).toBe('ip:203.0.113.7');
  });

  it('uses the first x-forwarded-for hop', () => {
    expect(
      keyOf({
        headers: { 'x-forwarded-for': '198.51.100.1, 70.41.3.18, 150.172.238.178' },
        remoteAddress: '10.0.0.5',
      }),
    ).toBe('ip:198.51.100.1');
  });

  it('falls back to the socket peer and strips the IPv4-mapped prefix', () => {
    expect(keyOf({ remoteAddress: '::ffff:127.0.0.1' })).toBe('ip:127.0.0.1');
    expect(keyOf({ remoteAddress: '::1' })).toBe('ip:::1');
  });

  it('falls back to a single shared bucket when no address is available', () => {
    expect(keyOf()).toBe('ip:unknown');
    expect(keyOf({ headers: { 'x-forwarded-for': '   ' } })).toBe('ip:unknown');
  });

  it('ignores blank cloudflare headers and uses the next source', () => {
    expect(keyOf({ headers: { 'cf-connecting-ip': '  ', 'x-forwarded-for': '198.51.100.9' } })).toBe(
      'ip:198.51.100.9',
    );
  });
});

describe('ipRateLimit', () => {
  it('allows up to the burst, sets sustained + burst headers, then rejects with Retry-After', async () => {
    const limiter = new InMemoryTokenBucket(() => 0);
    const middleware = ipRateLimit(limiter, async () => ({
      rateLimitIpBurst: 2,
      rateLimitIpPerMinute: 1,
    }));
    const request = fakeRequest({ headers: { 'cf-connecting-ip': '203.0.113.7' } });

    const first = fakeResponse();
    const firstNext = vi.fn() as unknown as NextFunction;
    await middleware(request, first.response, firstNext);
    expect(firstNext).toHaveBeenCalledTimes(1);
    // TD-9: standard headers report the sustained quota, the bucket lives under X-RateLimit-Burst.
    expect(first.state.headers['ratelimit-limit']).toBe('1');
    expect(first.state.headers['ratelimit-remaining']).toBe('0');
    expect(first.state.headers['ratelimit-reset']).toBe('60');
    expect(first.state.headers['x-ratelimit-burst-limit']).toBe('2');
    expect(first.state.headers['x-ratelimit-burst-remaining']).toBe('1');
    expect(first.state.statusCode).toBe(200);

    const second = fakeResponse();
    const secondNext = vi.fn() as unknown as NextFunction;
    await middleware(request, second.response, secondNext);
    expect(secondNext).toHaveBeenCalledTimes(1);
    expect(second.state.headers['x-ratelimit-burst-remaining']).toBe('0');

    const third = fakeResponse();
    const thirdNext = vi.fn() as unknown as NextFunction;
    await middleware(request, third.response, thirdNext);

    expect(thirdNext).not.toHaveBeenCalled();
    expect(third.state.statusCode).toBe(429);
    expect(third.state.headers['x-ratelimit-burst-limit']).toBe('2');
    expect(third.state.headers['ratelimit-limit']).toBe('1');
    expect(third.state.headers['retry-after']).toBe('60'); // one token at 1/min
    expect(third.state.headers['ratelimit-reset']).toBe('60');
    expect(third.state.body).toEqual({
      error: {
        message: 'Rate limit exceeded',
        type: 'rate_limit_error',
        code: 'rate_limit_exceeded',
        details: { retryAfterSeconds: 60 },
      },
    });
  });

  it('keeps separate buckets per IP', async () => {
    const limiter = new InMemoryTokenBucket(() => 0);
    const middleware = ipRateLimit(limiter, async () => ({
      rateLimitIpBurst: 1,
      rateLimitIpPerMinute: 1,
    }));
    const one = fakeResponse();
    const two = fakeResponse();
    const oneNext = vi.fn() as unknown as NextFunction;
    const twoNext = vi.fn() as unknown as NextFunction;

    await middleware(fakeRequest({ remoteAddress: '203.0.113.1' }), one.response, oneNext);
    await middleware(fakeRequest({ remoteAddress: '203.0.113.2' }), two.response, twoNext);

    expect(oneNext).toHaveBeenCalledTimes(1);
    expect(twoNext).toHaveBeenCalledTimes(1);
    expect(one.state.statusCode).toBe(200);
    expect(two.state.statusCode).toBe(200);
  });

  it('consumes exactly one token with the policy read for that request', async () => {
    const { calls, limiter } = recordingLimiter(() => allowed);
    const middleware = ipRateLimit(limiter, policySource);
    const { response } = fakeResponse();

    await middleware(
      fakeRequest({ headers: { 'cf-connecting-ip': '203.0.113.7' } }),
      response,
      vi.fn() as unknown as NextFunction,
    );

    expect(calls).toEqual([
      { key: 'ip:203.0.113.7', cost: 1, policy: { burst: 10, perMinute: 60 } },
    ]);
  });

  it('sends the gateway error envelope and never calls next when denied', async () => {
    const { limiter } = recordingLimiter(() => denied);
    const middleware = ipRateLimit(limiter, policySource);
    const { state, response } = fakeResponse();
    const next = vi.fn() as unknown as NextFunction;

    await middleware(fakeRequest(), response, next);

    expect(next).not.toHaveBeenCalled();
    expect(state.statusCode).toBe(429);
    expect(state.headers['retry-after']).toBe('3');
    expect(state.headers['ratelimit-reset']).toBe('3');
    expect(state.headers['ratelimit-limit']).toBe('60');
    expect(state.headers['x-ratelimit-burst-remaining']).toBe('0');
    expect(state.body).toMatchObject({
      error: { code: 'rate_limit_exceeded', details: { retryAfterSeconds: 3 } },
    });
  });

  it('fails open when the limiter throws (Redis down)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const middleware = ipRateLimit(
      {
        consume: async () => {
          throw new Error('redis down');
        },
      },
      policySource,
    );
    const { state, response } = fakeResponse();
    const next = vi.fn() as unknown as NextFunction;

    await expect(middleware(fakeRequest(), response, next)).resolves.toBeUndefined();

    expect(next).toHaveBeenCalledTimes(1);
    expect(state.statusCode).toBe(200);
    expect(state.body).toBeUndefined();
    expect(errors).toHaveBeenCalledWith('ip_rate_limit_failed_open', 'redis down');
    errors.mockRestore();
  });

  it('fails open when the policy itself cannot be read', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { limiter } = recordingLimiter(() => denied);
    const middleware = ipRateLimit(limiter, async () => {
      throw new Error('settings unavailable');
    });
    const next = vi.fn() as unknown as NextFunction;

    await middleware(fakeRequest(), fakeResponse().response, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalledWith('ip_rate_limit_failed_open', 'settings unavailable');
    errors.mockRestore();
  });
});

describe('ipRateLimit skip option', () => {
  it('bypasses the bucket and calls next when skip matches', async () => {
    const limiter = { consume: async () => ({ allowed: false, remaining: 0, retryAfterMs: 1, limit: 1 }) };
    const middleware = ipRateLimit(limiter, async () => ({ rateLimitIpBurst: 1, rateLimitIpPerMinute: 1 }), {
      skip: () => true,
    });
    const request = { headers: {}, socket: { remoteAddress: '127.0.0.1' } } as never;
    const response = { setHeader: () => undefined, status: () => response, json: () => undefined } as never;
    let nextCalls = 0;
    await middleware(request, response, () => {
      nextCalls += 1;
    });
    expect(nextCalls).toBe(1);
  });

  it('detects loopback addresses', () => {
    expect(isLoopback('127.0.0.1')).toBe(true);
    expect(isLoopback('127.5.5.5')).toBe(true);
    expect(isLoopback('::1')).toBe(true);
    expect(isLoopback('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopback('203.0.113.9')).toBe(false);
    expect(isLoopback(undefined)).toBe(false);
  });
});

describe('clientIpKey proxy trust', () => {
  const base = {
    headers: { 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '198.51.100.7, 10.0.0.1' },
    socket: { remoteAddress: '::ffff:10.1.2.3' },
  } as never;

  it('prefers forwarded headers when trusted', () => {
    expect(clientIpKey(base, true)).toBe('ip:203.0.113.9');
  });

  it('ignores forwarded headers when trust is off', () => {
    expect(clientIpKey(base, false)).toBe('ip:10.1.2.3');
  });
});
