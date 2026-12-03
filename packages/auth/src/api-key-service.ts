import { createHash, randomUUID } from 'node:crypto';
import {
  displayPrefix,
  generateApiKey,
  hashApiKey,
  looksLikeApiKey,
  verifyApiKey,
} from './key-crypto';

export interface SqlClient {
  query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
}

export interface ApiKeyRecord {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly prefix: string;
  readonly scopes: string[];
  readonly createdAt: Date;
  readonly lastUsedAt: Date | null;
  readonly revokedAt: Date | null;
}

export interface IssuedApiKey {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
  /** Plaintext secret, shown once. */
  readonly secret: string;
}

export interface VerifiedApiKey {
  readonly id: string;
  readonly userId: string;
  readonly scopes: string[];
}

const SELECT_COLUMNS =
  'id, user_id, name, prefix, scopes, created_at, last_used_at, revoked_at';

/**
 * API key lifecycle. Only hashes are stored; the plaintext exists in the response
 * of `issue` and nowhere else.
 */
interface CacheEntry {
  readonly value: VerifiedApiKey;
  readonly expiresAt: number;
}

export class ApiKeyService {
  /**
   * scrypt verification is intentionally slow (~50-100 ms). Verifying on every request would
   * dominate gateway latency, so a successful verification is cached briefly against a SHA-256
   * of the presented secret. Only the hash is kept in memory, never the secret.
   */
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly db: SqlClient,
    private readonly cacheTtlMs = 60_000,
    private readonly maxCacheEntries = 5_000,
    private readonly now: () => number = Date.now,
  ) {}

  async issue(input: {
    userId: string;
    name: string;
    scopes?: string[];
  }): Promise<IssuedApiKey> {
    const { secret, prefix } = generateApiKey();
    const keyHash = await hashApiKey(secret);
    const id = `key_${randomUUID()}`;
    const scopes = input.scopes?.length ? input.scopes : ['chat', 'models'];

    await this.db.query(
      `INSERT INTO api_keys (id, user_id, name, prefix, key_hash, scopes)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, input.userId, input.name, prefix, keyHash, scopes],
    );

    return { id, name: input.name, prefix, secret };
  }

  async list(userId: string): Promise<ApiKeyRecord[]> {
    const result = await this.db.query(
      `SELECT ${SELECT_COLUMNS} FROM api_keys WHERE user_id = $1 ORDER BY created_at DESC`,
      [userId],
    );
    return result.rows.map((row) => this.map(row));
  }

  async revoke(userId: string, keyId: string): Promise<boolean> {
    const result = await this.db.query(
      `UPDATE api_keys SET revoked_at = now()
        WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [keyId, userId],
    );
    const revoked = (result.rowCount ?? 0) > 0;
    // Revocation is rare; clearing the whole cache is simpler and safer than mapping id → secret.
    if (revoked) this.cache.clear();
    return revoked;
  }

  /**
   * Drop every cached verification for one user. Called when an admin disables an account, so a
   * key verified moments before the change cannot keep spending for the rest of the cache window.
   */
  invalidateUser(userId: string): void {
    for (const [cacheKey, entry] of this.cache) {
      if (entry.value.userId === userId) this.cache.delete(cacheKey);
    }
  }

  async verify(secret: string): Promise<VerifiedApiKey | null> {
    if (!looksLikeApiKey(secret)) return null;

    const cacheKey = createHash('sha256').update(secret).digest('hex');
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > this.now()) return cached.value;
    if (cached) this.cache.delete(cacheKey);

    const prefix = displayPrefix(secret);

    const result = await this.db.query(
      `SELECT k.id, k.user_id, k.key_hash, k.scopes, k.revoked_at, u.disabled
         FROM api_keys k
         JOIN "user" u ON u.id = k.user_id
        WHERE k.prefix = $1`,
      [prefix],
    );
    const row = result.rows[0];
    if (!row || row.revoked_at || row.disabled) return null;
    if (!(await verifyApiKey(secret, row.key_hash))) return null;

    // Best-effort telemetry; never block a request on it.
    void this.db
      .query(`UPDATE api_keys SET last_used_at = now() WHERE id = $1`, [row.id])
      .catch(() => undefined);

    const value: VerifiedApiKey = { id: row.id, userId: row.user_id, scopes: row.scopes };
    if (this.cache.size >= this.maxCacheEntries) this.cache.clear();
    this.cache.set(cacheKey, { value, expiresAt: this.now() + this.cacheTtlMs });
    return value;
  }

  private map(row: any): ApiKeyRecord {
    return {
      id: row.id,
      userId: row.user_id,
      name: row.name,
      prefix: row.prefix,
      scopes: row.scopes,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
      revokedAt: row.revoked_at,
    };
  }
}
