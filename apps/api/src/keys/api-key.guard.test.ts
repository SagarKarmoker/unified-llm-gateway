import { Reflector } from '@nestjs/core';
import { GatewayError } from '@gateway/contracts';
import { describe, expect, it } from 'vitest';
import type { ApiKeyService } from '@gateway/auth';
import { ApiKeyGuard } from './api-key.guard';

function contextFor(headers: Record<string, string>): any {
  return {
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
    getHandler: () => undefined,
    getClass: () => undefined,
  };
}

function guardWith(verified: Awaited<ReturnType<ApiKeyService['verify']>>, scopes?: string[]) {
  const keys = { verify: async () => verified } as unknown as ApiKeyService;
  const reflector = { getAllAndOverride: () => scopes } as unknown as Reflector;
  return new ApiKeyGuard(keys, reflector);
}

describe('ApiKeyGuard', () => {
  it('rejects a missing key', async () => {
    await expect(guardWith(null).canActivate(contextFor({}))).rejects.toBeInstanceOf(GatewayError);
  });

  it('rejects a non-bearer scheme', async () => {
    await expect(
      guardWith(null).canActivate(contextFor({ authorization: 'Basic abc' })),
    ).rejects.toMatchObject({ code: 'invalid_api_key' });
  });

  it('rejects an invalid key', async () => {
    await expect(
      guardWith(null).canActivate(contextFor({ authorization: 'Bearer sk_ullm_nope' })),
    ).rejects.toMatchObject({ code: 'invalid_api_key' });
  });

  it('accepts a valid key and attaches the tenant', async () => {
    const request = { headers: { authorization: 'Bearer sk_ullm_valid' } };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => undefined,
      getClass: () => undefined,
    } as any;
    const guard = guardWith({ id: 'key_1', userId: 'user_1', scopes: ['models'] });
    expect(await guard.canActivate(context)).toBe(true);
    expect(request).toMatchObject({ apiKeyId: 'key_1', userId: 'user_1', scopes: ['models'] });
  });

  it('rejects a key without the required scope', async () => {
    const guard = guardWith({ id: 'key_1', userId: 'user_1', scopes: ['chat'] }, ['admin']);
    await expect(
      guard.canActivate(contextFor({ authorization: 'Bearer sk_ullm_valid' })),
    ).rejects.toMatchObject({ code: 'model_not_allowed' });
  });
});
