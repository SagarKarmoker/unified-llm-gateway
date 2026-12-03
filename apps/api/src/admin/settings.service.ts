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
  /** Token bucket size for the session-authenticated admin surface. */
  readonly rateLimitAdminBurst: number;
  /** Sustained requests per minute for the admin surface (ledger and adjustments included). */
  readonly rateLimitAdminPerMinute: number;
  /** Token bucket size for the public NowPayments IPN endpoint, per client IP. */
  readonly rateLimitIpnBurst: number;
  /** Sustained IPN callbacks per minute per client IP. */
  readonly rateLimitIpnPerMinute: number;
  /** Reject signed IPN events whose provider timestamp is older than this (0 disables). */
  readonly ipnMaxAgeSeconds: number;
  /** Minimum top-up in micro-USD. */
  readonly minTopupMicro: string;
}

export const DEFAULT_SETTINGS: PlatformSettings = {
  marginBps: 1000,
  rateLimitBurst: 20,
  rateLimitPerMinute: 120,
  rateLimitIpBurst: 120,
  rateLimitIpPerMinute: 600,
  rateLimitAdminBurst: 30,
  rateLimitAdminPerMinute: 120,
  rateLimitIpnBurst: 30,
  rateLimitIpnPerMinute: 60,
  ipnMaxAgeSeconds: 3_600,
  minTopupMicro: '1000000',
};

/** Invalid overrides are ignored rather than clamped: throttling must never change silently. */
function envInt(
  env: Record<string, string | undefined>,
  name: string,
  min: number,
  max: number,
): number | undefined {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    console.warn('settings_env_override_ignored', { name, min, max });
    return undefined;
  }
  return value;
}

/**
 * Environment overrides for the admin/IPN knobs (TD-20, TD-25, TD-31).
 *
 * They seed the defaults, so a stored `platform_settings` row still wins: the dashboard stays the
 * source of truth once an admin edits a value. Reading `process.env` here is deliberate and
 * temporary — these keys belong in `@gateway/config`'s `EnvSchema` (outside this lane's paths), so
 * the parse is pure (`env` is injectable) and unit tested.
 */
export function envSettingOverrides(
  env: Record<string, string | undefined> = process.env,
): Partial<PlatformSettings> {
  const overrides: Partial<Record<keyof PlatformSettings, number>> = {
    rateLimitAdminBurst: envInt(env, 'RATE_LIMIT_ADMIN_BURST', 1, 100_000),
    rateLimitAdminPerMinute: envInt(env, 'RATE_LIMIT_ADMIN_PER_MINUTE', 1, 1_000_000),
    rateLimitIpnBurst: envInt(env, 'RATE_LIMIT_IPN_BURST', 1, 100_000),
    rateLimitIpnPerMinute: envInt(env, 'RATE_LIMIT_IPN_PER_MINUTE', 1, 1_000_000),
    // 0 is meaningful (disables the replay window), so the lower bound is 0 here.
    ipnMaxAgeSeconds: envInt(env, 'IPN_MAX_AGE_SECONDS', 0, 86_400),
  };
  return Object.fromEntries(
    Object.entries(overrides).filter(([, value]) => value !== undefined),
  ) as Partial<PlatformSettings>;
}

const CACHE_TTL_MS = 15_000;

/**
 * Admin-editable platform knobs. One JSON row keeps reads cheap and writes atomic;
 * consumers cache briefly so a settings edit takes effect without a restart.
 */
export class SettingsService {
  private cached: { value: PlatformSettings; expiresAt: number } | null = null;

  constructor(
    private readonly db: { pool: SqlClient },
    /** Injectable for tests; defaults to the process environment. */
    private readonly env: Record<string, string | undefined> = process.env,
  ) {}

  async get(): Promise<PlatformSettings> {
    if (this.cached && this.cached.expiresAt > Date.now()) return this.cached.value;

    const result = await this.db.pool.query(
      `SELECT value FROM platform_settings WHERE key = 'platform'`,
    );
    const stored = (result.rows[0]?.value ?? {}) as Partial<PlatformSettings>;
    // Precedence: stored row > env override > hardcoded safe default.
    const value = this.sanitize({
      ...DEFAULT_SETTINGS,
      ...envSettingOverrides(this.env),
      ...stored,
    });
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
    const adminBurst = Number(input.rateLimitAdminBurst);
    const adminPerMinute = Number(input.rateLimitAdminPerMinute);
    const ipnBurst = Number(input.rateLimitIpnBurst);
    const ipnPerMinute = Number(input.rateLimitIpnPerMinute);
    const ipnMaxAgeSeconds = Number(input.ipnMaxAgeSeconds);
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
    if (!Number.isInteger(adminBurst) || adminBurst < 1 || adminBurst > 100_000) {
      throw new GatewayError('invalid_request', 'rateLimitAdminBurst must be a positive integer');
    }
    if (!Number.isInteger(adminPerMinute) || adminPerMinute < 1 || adminPerMinute > 1_000_000) {
      throw new GatewayError(
        'invalid_request',
        'rateLimitAdminPerMinute must be a positive integer',
      );
    }
    if (!Number.isInteger(ipnBurst) || ipnBurst < 1 || ipnBurst > 100_000) {
      throw new GatewayError('invalid_request', 'rateLimitIpnBurst must be a positive integer');
    }
    if (!Number.isInteger(ipnPerMinute) || ipnPerMinute < 1 || ipnPerMinute > 1_000_000) {
      throw new GatewayError(
        'invalid_request',
        'rateLimitIpnPerMinute must be a positive integer',
      );
    }
    if (!Number.isInteger(ipnMaxAgeSeconds) || ipnMaxAgeSeconds < 0 || ipnMaxAgeSeconds > 86_400) {
      throw new GatewayError(
        'invalid_request',
        'ipnMaxAgeSeconds must be an integer between 0 and 86400 (0 disables the check)',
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
      rateLimitAdminBurst: adminBurst,
      rateLimitAdminPerMinute: adminPerMinute,
      rateLimitIpnBurst: ipnBurst,
      rateLimitIpnPerMinute: ipnPerMinute,
      ipnMaxAgeSeconds,
      minTopupMicro,
    };
  }
}
