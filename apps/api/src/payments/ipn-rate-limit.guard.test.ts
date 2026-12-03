import { describe, expect, it, vi } from 'vitest';
import type { RateLimitDecision, RateLimitPolicy } from '@gateway/ratelimit';
import type { Request } from 'express';
import type { SettingsService } from '../admin/settings.service';
import { IpnRateLimitGuard } from './ipn-rate-limit.guard';

const allowed: RateLimitDecision = { allowed: true, remaining: 28, retryAfterMs: 0, limit: 30 };
const denied: RateLimitDecision = {
  allowed: false,
  remaining: 0,
  retryAfterMs: 5_500,
  limit: 30,
};

interface Call {
  readonly key: string;
  readonly cost: number;
  readonly policy: RateLimitPolicy;
}

function guardWith(options: {
  decision?: RateLimitDecision | (() => Promise<never>);
  settings?: () => Promise<{ rateLimitIpnBurst: number; rateLimitIpnPerMinute: number }>;
  trustProxyHeaders?: boolean;
}) {
  const calls: Call[] = [];
  const limiter = {
    consume: async (key: string, cost: number, policy: RateLimitPolicy) => {
      if (typeof options.decision === 'function') return options.decision();
      calls.push({ key, cost, policy });
      return options.decision ?? allowed;
    },
  };
  const settings = {
    get:
      options.settings ??
      (async () => ({ rateLimitIpnBurst: 30, rateLimitIpnPerMinute: 60 })),
  } as unknown as Pick<SettingsService, 'get'>;
  const env = { TRUST_PROXY_HEADERS: options.trustProxyHeaders ?? true };
  return { guard: new IpnRateLimitGuard(limiter, settings, env), calls };
}

function contextFor(headers: Record<string, string | string[]>, remoteAddress?: string) {
  const responseHeaders: Record<string, string> = {};
  const context = {
    switchToHttp: () => ({
      getRequest: () => ({ headers, socket: { remoteAddress } }) as unknown as Request,
      getResponse: () => ({
        setHeader: (name: string, value: string) => {
          responseHeaders[name.toLowerCase()] = String(value);
        },
      }),
    }),
    getHandler: () => undefined,
    getClass: () => undefined,
  };
  return { context: context as never, responseHeaders };
}

describe('IpnRateLimitGuard (TD-25)', () => {
  it('buckets the callback per client IP in its own namespace', async () => {
    const { guard, calls } = guardWith({});
    const { context, responseHeaders } = contextFor(
      { 'cf-connecting-ip': '203.0.113.7' },
      '10.0.0.5',
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(calls).toEqual([
      { key: 'ipn:203.0.113.7', cost: 1, policy: { burst: 30, perMinute: 60 } },
    ]);
    expect(responseHeaders['ratelimit-limit']).toBe('60');
    expect(responseHeaders['x-ratelimit-burst-limit']).toBe('30');
  });

  it('ignores forwarded headers when proxy trust is off', async () => {
    const { guard, calls } = guardWith({ trustProxyHeaders: false });
    const { context } = contextFor({ 'cf-connecting-ip': '203.0.113.7' }, '::ffff:198.51.100.4');

    await guard.canActivate(context);

    expect(calls[0]?.key).toBe('ipn:198.51.100.4');
  });

  it('throws a rate_limit_exceeded error with retry-after when the bucket is empty', async () => {
    const { guard } = guardWith({ decision: denied });
    const { context, responseHeaders } = contextFor({ 'x-forwarded-for': '203.0.113.9' });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      code: 'rate_limit_exceeded',
      httpStatus: 429,
      details: { retryAfterSeconds: 6 },
    });
    expect(responseHeaders['retry-after']).toBe('6');
    expect(responseHeaders['ratelimit-reset']).toBe('6');
  });

  it('fails open when Redis throws, so a money callback is never dropped', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { guard } = guardWith({
      decision: async () => {
        throw new Error('redis down');
      },
    });

    await expect(guard.canActivate(contextFor({}).context)).resolves.toBe(true);
    expect(errors).toHaveBeenCalledWith('ipn_rate_limit_failed_open', 'redis down');
    errors.mockRestore();
  });

  it('fails open when the settings row cannot be read', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { guard } = guardWith({
      settings: async () => {
        throw new Error('settings unavailable');
      },
    });

    await expect(guard.canActivate(contextFor({}).context)).resolves.toBe(true);
    expect(errors).toHaveBeenCalledWith('ipn_rate_limit_failed_open', 'settings unavailable');
    errors.mockRestore();
  });
});
