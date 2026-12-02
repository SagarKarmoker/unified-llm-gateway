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

  it('scopes revocation to the owner', async () => {
    const { db, queries } = fakeDb();
    const service = new ApiKeyService(db);
    await service.revoke('user_1', 'key_1');
    const update = queries.find((query) => query.text.includes('UPDATE api_keys'));
    expect(update!.values).toEqual(['key_1', 'user_1']);
  });
});
