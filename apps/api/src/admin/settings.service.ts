import { randomUUID } from 'node:crypto';
import { GatewayError } from '@gateway/contracts';
import type { SqlClient } from '@gateway/ledger';

export interface PlatformSettings {
  /** Default platform margin when a model has no pricing rule. */
  readonly marginBps: number;
  /** Token bucket size per API key. */
  readonly rateLimitBurst: number;
  /** Sustained requests per minute per API key. */
  readonly rateLimitPerMinute: number;
  /** Token bucket size per client IP (pre-auth). */
  readonly rateLimitIpBurst: number;
  /** Sustained requests per minute per client IP (pre-auth). */
  readonly rateLimitIpPerMinute: number;
  /** Minimum top-up in micro-USD. */
  readonly minTopupMicro: string;
}

export const DEFAULT_SETTINGS: PlatformSettings = {
  marginBps: 1000,
  rateLimitBurst: 20,
  rateLimitPerMinute: 120,
  rateLimitIpBurst: 120,
  rateLimitIpPerMinute: 600,
  minTopupMicro: '1000000',
};

const CACHE_TTL_MS = 15_000;

/**
 * Admin-editable platform knobs. One JSON row keeps reads cheap and writes atomic;
 * consumers cache briefly so a settings edit takes effect without a restart.
 */
export class SettingsService {
  private cached: { value: PlatformSettings; expiresAt: number } | null = null;

  constructor(private readonly db: { pool: SqlClient }) {}

  async get(): Promise<PlatformSettings> {
    if (this.cached && this.cached.expiresAt > Date.now()) return this.cached.value;

    const result = await this.db.pool.query(
      `SELECT value FROM platform_settings WHERE key = 'platform'`,
    );
    const stored = (result.rows[0]?.value ?? {}) as Partial<PlatformSettings>;
    const value = this.sanitize({ ...DEFAULT_SETTINGS, ...stored });
    this.cached = { value, expiresAt: Date.now() + CACHE_TTL_MS };
    return value;
  }

  async update(patch: Partial<PlatformSettings>, actorId: string): Promise<PlatformSettings> {
    const current = await this.get();
    // A DTO instance can carry `undefined` for absent fields; never let that erase a value.
    const defined = Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== undefined),
    ) as Partial<PlatformSettings>;
    const next = this.sanitize({ ...current, ...defined });

    await this.db.pool.query(
      `INSERT INTO platform_settings (key, value, updated_by, updated_at)
       VALUES ('platform', $1, $2, now())
       ON CONFLICT (key) DO UPDATE
         SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(next), actorId],
    );
    this.cached = { value: next, expiresAt: Date.now() + CACHE_TTL_MS };

    await this.db.pool.query(
      `INSERT INTO audit_log (id, actor_id, action, target, metadata)
       VALUES ($1, $2, 'admin.settings', 'platform', $3)`,
      [`audit_${randomUUID()}`, actorId, JSON.stringify(next)],
    );

    return next;
  }

  private sanitize(input: PlatformSettings): PlatformSettings {
    const marginBps = Number(input.marginBps);
    const burst = Number(input.rateLimitBurst);
    const perMinute = Number(input.rateLimitPerMinute);
    const ipBurst = Number(input.rateLimitIpBurst);
    const ipPerMinute = Number(input.rateLimitIpPerMinute);
    let minTopupMicro: string;
    try {
      minTopupMicro = BigInt(input.minTopupMicro).toString();
    } catch {
      throw new GatewayError('invalid_request', 'minTopupMicro must be an integer string');
    }

    if (!Number.isInteger(marginBps) || marginBps < 0 || marginBps > 10_000) {
      throw new GatewayError('invalid_request', 'marginBps must be an integer between 0 and 10000');
    }
    if (!Number.isInteger(burst) || burst < 1 || burst > 100_000) {
      throw new GatewayError('invalid_request', 'rateLimitBurst must be a positive integer');
    }
    if (!Number.isInteger(perMinute) || perMinute < 1 || perMinute > 1_000_000) {
      throw new GatewayError('invalid_request', 'rateLimitPerMinute must be a positive integer');
    }
    if (!Number.isInteger(ipBurst) || ipBurst < 1 || ipBurst > 100_000) {
      throw new GatewayError('invalid_request', 'rateLimitIpBurst must be a positive integer');
    }
    if (!Number.isInteger(ipPerMinute) || ipPerMinute < 1 || ipPerMinute > 1_000_000) {
      throw new GatewayError(
        'invalid_request',
        'rateLimitIpPerMinute must be a positive integer',
      );
    }
    if (BigInt(minTopupMicro) < 0n) {
      throw new GatewayError('invalid_request', 'minTopupMicro must be non-negative');
    }

    return {
      marginBps,
      rateLimitBurst: burst,
      rateLimitPerMinute: perMinute,
      rateLimitIpBurst: ipBurst,
      rateLimitIpPerMinute: ipPerMinute,
      minTopupMicro,
    };
  }
}
