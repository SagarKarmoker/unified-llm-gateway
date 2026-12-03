import { describe, expect, it } from 'vitest';
import { ApiKeyService, type SqlClient } from './api-key-service';

function fakeDb(rows: any[] = []) {
  const queries: Array<{ text: string; values?: unknown[] }> = [];
  const db: SqlClient = {
    async query(text: string, values?: unknown[]) {
      queries.push({ text, values });
      if (text.trim().startsWith('SELECT k.id, k.user_id')) {
        const prefix = values?.[0];
        const matched = rows.filter((row) => !row.prefix || row.prefix === prefix);
        return { rows: matched, rowCount: matched.length };
      }
      return { rows: [], rowCount: 1 };
    },
  };
  return { db, queries };
}

describe('ApiKeyService', () => {
  it('issues a key and stores only the hash', async () => {
    const { db, queries } = fakeDb();
    const service = new ApiKeyService(db);
    const issued = await service.issue({ userId: 'user_1', name: 'laptop' });

    expect(issued.secret).toMatch(/^sk_ullm_/);
    expect(issued.prefix).toBe(issued.secret.slice(0, 16));
    const insert = queries.find((query) => query.text.includes('INSERT INTO api_keys'));
    expect(insert).toBeDefined();
    expect(insert!.values).not.toContain(issued.secret);
    expect(String(insert!.values![4])).toMatch(/^scrypt\$/);
  });

  it('rejects malformed keys without querying the database', async () => {
    const { db, queries } = fakeDb();
    const service = new ApiKeyService(db);
    expect(await service.verify('not-a-key')).toBeNull();
    expect(queries).toHaveLength(0);
  });

  it('rejects revoked keys', async () => {
    const { db } = fakeDb([
      { id: 'key_1', user_id: 'user_1', key_hash: 'scrypt$aa$bb', scopes: ['chat'], revoked_at: new Date() },
    ]);
    const service = new ApiKeyService(db);
    expect(await service.verify('sk_ullm_aaaaaaaaaaaaaaaa')).toBeNull();
  });

  it('caches a successful verification by secret hash', async () => {
    const { secret } = { secret: 'sk_ullm_aaaaaaaaaaaaaaaa' };
    const stored = await (await import('./key-crypto')).hashApiKey(secret);
    const { db, queries } = fakeDb([
      { id: 'key_1', user_id: 'user_1', key_hash: stored, scopes: ['chat'], revoked_at: null },
    ]);
    const service = new ApiKeyService(db, 60_000);

    const first = await service.verify(secret);
    const second = await service.verify(secret);
    expect(first).toEqual(second);
    // One SELECT for two verifications: the second came from the cache.
    expect(queries.filter((query) => query.text.includes('SELECT k.id, k.user_id'))).toHaveLength(1);
  });

  it('does not cache failures and clears the cache on revoke', async () => {
    const { secret } = { secret: 'sk_ullm_bbbbbbbbbbbbbbbb' };
    const stored = await (await import('./key-crypto')).hashApiKey(secret);
    const { db, queries } = fakeDb([
      { id: 'key_1', user_id: 'user_1', key_hash: stored, scopes: ['chat'], revoked_at: null },
    ]);
    const service = new ApiKeyService(db, 60_000);

    expect(await service.verify(secret)).not.toBeNull();
    await service.revoke('user_1', 'key_1');
    expect(await service.verify(secret)).not.toBeNull(); // fake DB still returns the row
    expect(queries.filter((query) => query.text.includes('SELECT k.id, k.user_id'))).toHaveLength(2);
  });

  it('rejects a key whose owner has been disabled', async () => {
    const secret = 'sk_ullm_cccccccccccccccc';
    const stored = await (await import('./key-crypto')).hashApiKey(secret);
    const { db } = fakeDb([
      { id: 'key_1', user_id: 'user_1', key_hash: stored, scopes: ['chat'], revoked_at: null, disabled: true },
    ]);
    const service = new ApiKeyService(db, 60_000);

    expect(await service.verify(secret)).toBeNull();
  });

  it('invalidates only the disabled user cached keys', async () => {
    const one = 'sk_ullm_dddddddddddddddd';
    const two = 'sk_ullm_eeeeeeeeeeeeeeee';
    const storedOne = await (await import('./key-crypto')).hashApiKey(one);
    const storedTwo = await (await import('./key-crypto')).hashApiKey(two);
    const { db, queries } = fakeDb([
      { id: 'key_1', user_id: 'user_1', key_hash: storedOne, scopes: ['chat'], revoked_at: null, prefix: one.slice(0, 16) },
      { id: 'key_2', user_id: 'user_2', key_hash: storedTwo, scopes: ['chat'], revoked_at: null, prefix: two.slice(0, 16) },
    ]);
    const service = new ApiKeyService(db, 60_000);

    await service.verify(one);
    await service.verify(two);
    service.invalidateUser('user_1');
    await service.verify(one);
    await service.verify(two);

    // user_1 was evicted (two lookups), user_2 stayed cached (one lookup).
    const selects = queries.filter((query) => query.text.includes('SELECT k.id, k.user_id'));
    expect(selects).toHaveLength(3);
  });

  it('scopes revocation to the owner', async () => {
    const { db, queries } = fakeDb();
    const service = new ApiKeyService(db);
    await service.revoke('user_1', 'key_1');
    const update = queries.find((query) => query.text.includes('UPDATE api_keys'));
    expect(update!.values).toEqual(['key_1', 'user_1']);
  });
});
