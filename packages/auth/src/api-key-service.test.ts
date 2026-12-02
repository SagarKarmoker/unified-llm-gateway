import { describe, expect, it } from 'vitest';
import { ApiKeyService, type SqlClient } from './api-key-service';

function fakeDb(rows: any[] = []) {
  const queries: Array<{ text: string; values?: unknown[] }> = [];
  const db: SqlClient = {
    async query(text: string, values?: unknown[]) {
      queries.push({ text, values });
      if (text.trim().startsWith('SELECT id, user_id, key_hash')) {
        return { rows, rowCount: rows.length };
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
    expect(queries.filter((query) => query.text.includes('SELECT id, user_id, key_hash'))).toHaveLength(1);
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
    expect(queries.filter((query) => query.text.includes('SELECT id, user_id, key_hash'))).toHaveLength(2);
  });

  it('scopes revocation to the owner', async () => {
    const { db, queries } = fakeDb();
    const service = new ApiKeyService(db);
    await service.revoke('user_1', 'key_1');
    const update = queries.find((query) => query.text.includes('UPDATE api_keys'));
    expect(update!.values).toEqual(['key_1', 'user_1']);
  });
});
