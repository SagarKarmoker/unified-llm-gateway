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

/** Records `api_keys.last_used_at` writes without touching a database. */
function recordingDb(options: { fail?: boolean } = {}) {
  const calls: unknown[][] = [];
  const db = {
    calls,
    query: async (text: string, values?: unknown[]) => {
      calls.push([text, values]);
      if (options.fail) throw new Error('database is down');
      return { rows: [], rowCount: 1 };
    },
  };
  return db;
}

const validKey = { id: 'key_1', userId: 'user_1', scopes: ['chat'] };

/** Lets the fire-and-forget microtask chain settle before asserting on it. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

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

  describe('last_used_at touch (TD-37)', () => {
    it('stamps the key once per cache window without awaiting the write', async () => {
      let clock = 1_000_000;
      const db = recordingDb();
      const guard = new ApiKeyGuard(
        { verify: async () => validKey } as unknown as ApiKeyService,
        { getAllAndOverride: () => ['chat'] } as unknown as Reflector,
        db,
        () => clock,
      );
      const context = contextFor({ authorization: 'Bearer sk_ullm_valid' });

      expect(await guard.canActivate(context)).toBe(true);
      await flush();
      expect(db.calls).toHaveLength(1);
      expect(String(db.calls[0]![0])).toMatch(/UPDATE api_keys SET last_used_at = now\(\)/);
      expect(db.calls[0]![1]).toEqual(['key_1']);

      // Same window: cache hits must not write again.
      clock += 30_000;
      expect(await guard.canActivate(context)).toBe(true);
      await flush();
      expect(db.calls).toHaveLength(1);

      // Next window: refreshed.
      clock += 31_000;
      expect(await guard.canActivate(context)).toBe(true);
      await flush();
      expect(db.calls).toHaveLength(2);
    });

    it('throttles per key, not globally', async () => {
      let clock = 1_000_000;
      const db = recordingDb();
      const keys = {
        verify: async (secret: string) => ({
          ...validKey,
          id: secret.endsWith('two') ? 'key_2' : 'key_1',
        }),
      } as unknown as ApiKeyService;
      const guard = new ApiKeyGuard(
        keys,
        { getAllAndOverride: () => ['chat'] } as unknown as Reflector,
        db,
        () => clock,
      );

      await guard.canActivate(contextFor({ authorization: 'Bearer sk_ullm_one' }));
      await guard.canActivate(contextFor({ authorization: 'Bearer sk_ullm_two' }));
      await flush();
      expect(db.calls.map((call) => call[1])).toEqual([['key_1'], ['key_2']]);
    });

    it('swallows a failing stamp and still authenticates', async () => {
      const db = recordingDb({ fail: true });
      const guard = new ApiKeyGuard(
        { verify: async () => validKey } as unknown as ApiKeyService,
        { getAllAndOverride: () => ['chat'] } as unknown as Reflector,
        db,
        () => 1_000_000,
      );

      const request = { headers: { authorization: 'Bearer sk_ullm_valid' } };
      const context = {
        switchToHttp: () => ({ getRequest: () => request }),
        getHandler: () => undefined,
        getClass: () => undefined,
      } as any;

      expect(await guard.canActivate(context)).toBe(true);
      await flush();
      expect(request).toMatchObject({ apiKeyId: 'key_1', userId: 'user_1' });
      expect(db.calls).toHaveLength(1);
    });

    it('works without a database handle (unit wiring) and never touches a revoked key', async () => {
      const withoutDb = guardWith(validKey);
      expect(
        await withoutDb.canActivate(contextFor({ authorization: 'Bearer sk_ullm_valid' })),
      ).toBe(true);

      const db = recordingDb();
      const guard = new ApiKeyGuard(
        { verify: async () => null } as unknown as ApiKeyService,
        { getAllAndOverride: () => undefined } as unknown as Reflector,
        db,
      );
      await expect(
        guard.canActivate(contextFor({ authorization: 'Bearer sk_ullm_revoked' })),
      ).rejects.toMatchObject({ code: 'invalid_api_key' });
      await flush();
      expect(db.calls).toHaveLength(0);
    });
  });
});
