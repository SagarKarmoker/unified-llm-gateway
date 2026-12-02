import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { InMemoryTokenBucket } from '@gateway/ratelimit';
import { RateLimitGuard } from './rate-limit.guard';

const settings = { get: async () => ({ rateLimitBurst: 2, rateLimitPerMinute: 1, marginBps: 1000, minTopupMicro: '1000000' }) } as any;

function contextFor(apiKeyId?: string): any {
  const headers: Record<string, string> = {};
  return {
    switchToHttp: () => ({
      getRequest: () => ({ apiKeyId }),
      getResponse: () => ({ setHeader: (key: string, value: string) => (headers[key] = value) }),
    }),
    getHandler: () => undefined,
    getClass: () => undefined,
    headers,
  };
}

describe('RateLimitGuard', () => {
  it('allows up to the burst and then rejects with retry-after', async () => {
    const limiter = new InMemoryTokenBucket();
    const reflector = { getAllAndOverride: () => 1 } as unknown as Reflector;
    const guard = new RateLimitGuard(limiter, reflector, settings);

    expect(await guard.canActivate(contextFor('key_1'))).toBe(true);
    expect(await guard.canActivate(contextFor('key_1'))).toBe(true);
    await expect(guard.canActivate(contextFor('key_1'))).rejects.toMatchObject({
      code: 'rate_limit_exceeded',
      httpStatus: 429,
    });
  });

  it('fails open when no api key is attached', async () => {
    const limiter = { consume: async () => ({ allowed: false, remaining: 0, retryAfterMs: 1, limit: 1 }) };
    const reflector = { getAllAndOverride: () => 1 } as unknown as Reflector;
    const guard = new RateLimitGuard(limiter, reflector, settings);
    expect(await guard.canActivate(contextFor(undefined))).toBe(true);
  });
});
