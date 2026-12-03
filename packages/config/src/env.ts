import { z } from 'zod';

/**
 * Single source of truth for environment configuration.
 * Fail-fast: the process must not start with an invalid configuration.
 */
/** `FOO=` in a dotenv file means "unset", not "empty string". */
const optionalString = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().min(1).optional(),
);
/** Same empty-is-unset rule with a minimum length, for shared secrets. */
const optionalSecret = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().min(16).optional(),
);

export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  DATABASE_URL: z.string().url(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  REDIS_URL: z.string().url(),

  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  BETTER_AUTH_URL: z.string().url().default('http://localhost:3000'),
  TRUSTED_ORIGINS: z.string().default('http://localhost:5173'),

  GATEWAY_MARGIN_BPS: z.coerce.number().int().min(0).max(10_000).default(1000),
  WORKER_REAP_INTERVAL_MS: z.coerce.number().int().min(1_000).max(86_400_000).default(300_000),
  WORKER_RECONCILE_INTERVAL_MS: z.coerce.number().int().min(1_000).max(86_400_000).default(3_600_000),
  WORKER_HOLD_TTL_MS: z.coerce.number().int().min(1_000).max(86_400_000).default(900_000),
  WORKER_INTENT_TTL_MS: z.coerce.number().int().min(60_000).max(604_800_000).default(3_600_000),

  PROVIDER_FAILURE_THRESHOLD: z.coerce.number().int().min(1).max(100).default(3),
  PROVIDER_COOLDOWN_MS: z.coerce.number().int().min(100).max(3_600_000).default(30_000),

  RATE_LIMIT_BURST: z.coerce.number().int().min(1).max(100_000).default(20),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(1_000_000).default(120),
  /** Per-client-IP bucket applied to every request before auth. */
  TRUST_PROXY_HEADERS: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  RATE_LIMIT_IP_BURST: z.coerce.number().int().min(1).max(100_000).default(120),
  RATE_LIMIT_IP_PER_MINUTE: z.coerce.number().int().min(1).max(1_000_000).default(600),
  /** Admin dashboard bucket (session-keyed), separate from inference traffic. */
  RATE_LIMIT_ADMIN_BURST: z.coerce.number().int().min(1).max(100_000).default(30),
  RATE_LIMIT_ADMIN_PER_MINUTE: z.coerce.number().int().min(1).max(1_000_000).default(120),
  /** Payment IPN bucket (IP-keyed) and the signed-event replay window. */
  RATE_LIMIT_IPN_BURST: z.coerce.number().int().min(1).max(100_000).default(30),
  RATE_LIMIT_IPN_PER_MINUTE: z.coerce.number().int().min(1).max(1_000_000).default(60),
  IPN_MAX_AGE_SECONDS: z.coerce.number().int().min(0).max(86_400).default(3_600),

  /** Optional shared secret for GET /metrics; unset leaves the endpoint open (local only). */
  METRICS_TOKEN: optionalSecret,

  GATEWAY_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(600_000).default(30_000),
  /** Opt-in per-request span tree in the access log (`http_spans`). */
  TRACE_SPANS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),

  NOWPAYMENTS_API_KEY: optionalString,
  NOWPAYMENTS_IPN_SECRET: optionalString,
  /** auto = NowPayments when credentials exist, otherwise the mock provider. */
  PAYMENTS_PROVIDER: z.enum(['auto', 'mock', 'nowpayments']).default('auto'),
  /** Safety interlock: real invoices are only created when this is explicitly true. */
  ALLOW_LIVE_PAYMENTS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  MOCK_IPN_SECRET: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().min(1).default('mock-ipn-secret'),
  ),
  NOWPAYMENTS_IPN_URL: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().url().optional(),
  ),
  NOWPAYMENTS_API_BASE: z.string().url().default('https://api-sandbox.nowpayments.io/v1'),
});

export type Env = z.infer<typeof EnvSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n- ${issues.join('\n- ')}`);
    this.name = 'EnvValidationError';
  }
}

/**
 * Parse an environment bag. Never read `process.env` directly anywhere else —
 * inject the resulting object instead (testable, typed, fail-fast).
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`),
    );
  }
  return result.data;
}
