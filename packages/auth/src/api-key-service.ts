import { randomUUID } from 'node:crypto';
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
export class ApiKeyService {
  constructor(private readonly db: SqlClient) {}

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
    return (result.rowCount ?? 0) > 0;
  }

  async verify(secret: string): Promise<VerifiedApiKey | null> {
    if (!looksLikeApiKey(secret)) return null;
    const prefix = displayPrefix(secret);

    const result = await this.db.query(
      `SELECT id, user_id, key_hash, scopes, revoked_at FROM api_keys WHERE prefix = $1`,
      [prefix],
    );
    const row = result.rows[0];
    if (!row || row.revoked_at) return null;
    if (!(await verifyApiKey(secret, row.key_hash))) return null;

    // Best-effort telemetry; never block a request on it.
    void this.db
      .query(`UPDATE api_keys SET last_used_at = now() WHERE id = $1`, [row.id])
      .catch(() => undefined);

    return { id: row.id, userId: row.user_id, scopes: row.scopes };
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
