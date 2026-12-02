/** Atomic token bucket: refill and consume in one Redis round trip. */
const LUA = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refillPerMs = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local cost = tonumber(ARGV[4])

local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])
if tokens == nil then
  tokens = capacity
  ts = now
end
if now > ts then
  tokens = math.min(capacity, tokens + (now - ts) * refillPerMs)
  ts = now
end

local allowed = 0
if tokens >= cost then
  tokens = tokens - cost
  allowed = 1
end

redis.call('HSET', key, 'tokens', tokens, 'ts', ts)
redis.call('PEXPIRE', key, math.ceil(capacity / refillPerMs) + 1000)
return { allowed, tostring(tokens) }
`;

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterMs: number;
  readonly limit: number;
}

export interface RateLimitPolicy {
  /** Bucket size (maximum burst). */
  readonly burst: number;
  /** Sustained rate. */
  readonly perMinute: number;
}

export interface RedisLike {
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

/**
 * Redis-backed token bucket. Fails open (allow + flag) when Redis is unavailable:
 * availability of the API outranks perfect throttling, and the caller logs the fallback.
 */
export class RedisTokenBucket {
  constructor(
    private readonly redis: RedisLike,
    private readonly policy: RateLimitPolicy,
    private readonly onError?: (error: unknown) => void,
  ) {}

  async consume(key: string, cost = 1): Promise<RateLimitDecision> {
    const now = Date.now();
    const refillPerMs = this.policy.perMinute / 60_000;
    try {
      const raw = (await this.redis.eval(
        LUA,
        1,
        `ratelimit:${key}`,
        this.policy.burst,
        refillPerMs,
        now,
        cost,
      )) as [number, string];
      const [allowed, tokens] = [Number(raw[0]), Number(raw[1])];
      const shortfall = allowed ? 0 : Math.max(0, cost - tokens);
      return {
        allowed: allowed === 1,
        remaining: Math.max(0, Math.floor(tokens)),
        retryAfterMs: shortfall === 0 ? 0 : Math.ceil(shortfall / refillPerMs),
        limit: this.policy.burst,
      };
    } catch (error) {
      this.onError?.(error);
      return { allowed: true, remaining: this.policy.burst, retryAfterMs: 0, limit: this.policy.burst };
    }
  }
}

/** Deterministic in-memory implementation for unit tests and local fallback. */
export class InMemoryTokenBucket {
  private readonly buckets = new Map<string, { tokens: number; ts: number }>();

  constructor(
    private readonly policy: RateLimitPolicy,
    private readonly clock: () => number = Date.now,
  ) {}

  async consume(key: string, cost = 1): Promise<RateLimitDecision> {
    const now = this.clock();
    const refillPerMs = this.policy.perMinute / 60_000;
    const bucket = this.buckets.get(key) ?? { tokens: this.policy.burst, ts: now };
    bucket.tokens = Math.min(
      this.policy.burst,
      bucket.tokens + Math.max(0, now - bucket.ts) * refillPerMs,
    );
    bucket.ts = now;

    const allowed = bucket.tokens >= cost;
    if (allowed) bucket.tokens -= cost;
    this.buckets.set(key, bucket);

    const shortfall = allowed ? 0 : Math.max(0, cost - bucket.tokens);
    return {
      allowed,
      remaining: Math.max(0, Math.floor(bucket.tokens)),
      retryAfterMs: shortfall === 0 ? 0 : Math.ceil(shortfall / refillPerMs),
      limit: this.policy.burst,
    };
  }
}
