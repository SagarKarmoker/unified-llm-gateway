import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { InMemoryTokenBucket } from '@gateway/ratelimit';
import type { Request } from 'express';
import { RATE_LIMIT_BUCKET_METADATA, RATE_LIMIT_METADATA, RateLimitGuard } from './rate-limit.guard';

const settings = {
  get: async () => ({
    rateLimitBurst: 2,
    rateLimitPerMinute: 1,
    rateLimitAdminBurst: 1,
    rateLimitAdminPerMinute: 60,
    marginBps: 1000,
    minTopupMicro: '1000000',
  }),
} as never;

interface RequestState {
  apiKeyId?: string;
  user?: { id: string };
}

function contextFor(state: RequestState): { context: never; headers: Record<string, string> } {
  const headers: Record<string, string> = {};
  const request = { apiKeyId: state.apiKeyId, user: state.user };
  const context = {
    switchToHttp: () => ({
      getRequest: () => request as unknown as Request,
      getResponse: () => ({
        setHeader: (key: string, value: string) => {
          headers[key.toLowerCase()] = String(value);
        },
      }),
    }),
    getHandler: () => undefined,
    getClass: () => undefined,
  };
  return { context: context as never, headers };
}

/** Metadata lookup keyed exactly like `Reflector.getAllAndOverride`. */
function reflectorWith(metadata: { cost?: number; bucket?: 'session' | 'admin' }): Reflector {
  return {
    getAllAndOverride: (key: string) => {
      if (key === RATE_LIMIT_METADATA) return metadata.cost;
      if (key === RATE_LIMIT_BUCKET_METADATA) return metadata.bucket;
      return undefined;
    },
  } as unknown as Reflector;
}

describe('RateLimitGuard', () => {
  it('allows up to the burst and then rejects with retry-after', async () => {
    const limiter = new InMemoryTokenBucket();
    const guard = new RateLimitGuard(limiter, reflectorWith({}), settings);

    expect(await guard.canActivate(contextFor({ apiKeyId: 'key_1' }).context)).toBe(true);
    expect(await guard.canActivate(contextFor({ apiKeyId: 'key_1' }).context)).toBe(true);
    await expect(guard.canActivate(contextFor({ apiKeyId: 'key_1' }).context)).rejects.toMatchObject({
      code: 'rate_limit_exceeded',
      httpStatus: 429,
    });
  });

  it('fails open when no api key is attached', async () => {
    const limiter = { consume: async () => ({ allowed: false, remaining: 0, retryAfterMs: 1, limit: 1 }) };
    const guard = new RateLimitGuard(limiter, reflectorWith({}), settings);
    expect(await guard.canActivate(contextFor({}).context)).toBe(true);
  });

  // TD-9: the limit headers used to report the burst as the limit. They now separate the sustained
  // quota (standard headers) from the bucket (X-RateLimit-Burst-*).
  describe('header taxonomy', () => {
    it('emits sustained RateLimit-* plus burst X-RateLimit-Burst-*', async () => {
      const limiter = { consume: async () => ({ allowed: true, remaining: 1, retryAfterMs: 0, limit: 2 }) };
      const guard = new RateLimitGuard(limiter, reflectorWith({}), settings);

      const { context, headers } = contextFor({ apiKeyId: 'key_1' });
      await guard.canActivate(context);

      expect(headers['ratelimit-limit']).toBe('1'); // sustained per minute
      expect(headers['ratelimit-remaining']).toBe('0'); // one of one spent
      expect(headers['ratelimit-reset']).toBe('60');
      expect(headers['x-ratelimit-burst-limit']).toBe('2');
      expect(headers['x-ratelimit-burst-remaining']).toBe('1');
      // Deprecated aliases now mirror the sustained values.
      expect(headers['x-ratelimit-limit']).toBe('1');
      expect(headers['x-ratelimit-remaining']).toBe('0');
    });

    it('sets retry-after and the reset horizon when denied', async () => {
      const limiter = {
        consume: async () => ({ allowed: false, remaining: 0, retryAfterMs: 4_200, limit: 2 }),
      };
      const guard = new RateLimitGuard(limiter, reflectorWith({}), settings);

      const { context, headers } = contextFor({ apiKeyId: 'key_1' });
      await expect(guard.canActivate(context)).rejects.toMatchObject({
        details: { retryAfterSeconds: 5 },
      });
      expect(headers['retry-after']).toBe('5');
      expect(headers['ratelimit-reset']).toBe('5');
    });
  });

  // TD-20: admin routes get their own per-user bucket and their own admin-editable limits.
  describe('admin bucket', () => {
    it('buckets admin routes by user under the admin namespace with admin limits', async () => {
      const calls: { key: string; cost: number }[] = [];
      const policies: { burst: number; perMinute: number }[] = [];
      const limiter = {
        consume: async (key: string, cost: number, policy: { burst: number; perMinute: number }) => {
          calls.push({ key, cost });
          policies.push(policy);
          return { allowed: true, remaining: 0, retryAfterMs: 0, limit: policy.burst };
        },
      };
      const guard = new RateLimitGuard(limiter, reflectorWith({ bucket: 'admin', cost: 2 }), settings);

      await guard.canActivate(contextFor({ user: { id: 'user_admin' } }).context);

      expect(calls).toEqual([{ key: 'admin:user_admin', cost: 2 }]);
      expect(policies).toEqual([{ burst: 1, perMinute: 60 }]);
    });

    it('rejects past the admin burst and keeps the console bucket untouched', async () => {
      const limiter = new InMemoryTokenBucket(() => 0);
      const guard = new RateLimitGuard(limiter, reflectorWith({ bucket: 'admin' }), settings);
      const consoleGuard = new RateLimitGuard(limiter, reflectorWith({}), settings);
      const adminContext = () => contextFor({ user: { id: 'admin_1' } }).context;

      expect(await guard.canActivate(adminContext())).toBe(true);
      await expect(guard.canActivate(adminContext())).rejects.toMatchObject({
        code: 'rate_limit_exceeded',
      });

      // The same user's console/playground budget is a different bucket (2 burst, 1/min).
      expect(await consoleGuard.canActivate(adminContext())).toBe(true);
      expect(await consoleGuard.canActivate(adminContext())).toBe(true);
      await expect(consoleGuard.canActivate(adminContext())).rejects.toMatchObject({
        code: 'rate_limit_exceeded',
      });
    });

    it('fails open when the admin user was not attached (guard order changed)', async () => {
      const limiter = { consume: async () => ({ allowed: false, remaining: 0, retryAfterMs: 1, limit: 1 }) };
      const guard = new RateLimitGuard(limiter, reflectorWith({ bucket: 'admin' }), settings);
      expect(await guard.canActivate(contextFor({}).context)).toBe(true);
    });
  });

  describe('session bucket', () => {
    it('keys session-authenticated console routes per user', async () => {
      const keys: string[] = [];
      const limiter = {
        consume: async (key: string) => {
          keys.push(key);
          return { allowed: true, remaining: 1, retryAfterMs: 0, limit: 2 };
        },
      };
      const guard = new RateLimitGuard(limiter, reflectorWith({}), settings);

      await guard.canActivate(contextFor({ user: { id: 'user_console' } }).context);
      expect(keys).toEqual(['session:user_console']);
    });
  });
});
