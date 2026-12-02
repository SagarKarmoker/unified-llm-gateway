import { describe, expect, it } from 'vitest';
import { InMemoryTokenBucket, RedisTokenBucket } from './token-bucket';

const policy1 = { burst: 1, perMinute: 1 };
const policy2 = { burst: 2, perMinute: 60_000 };
const policy3 = { burst: 3, perMinute: 60 };
const policy10 = { burst: 10, perMinute: 1 };

describe('InMemoryTokenBucket', () => {
  it('allows the burst then rejects', async () => {
    const bucket = new InMemoryTokenBucket();
    expect((await bucket.consume('key_1', 1, policy3)).allowed).toBe(true);
    expect((await bucket.consume('key_1', 1, policy3)).allowed).toBe(true);
    expect((await bucket.consume('key_1', 1, policy3)).allowed).toBe(true);
    const denied = await bucket.consume('key_1', 1, policy3);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBeGreaterThan(0);
  });

  it('refills over time', async () => {
    let now = 0;
    const bucket = new InMemoryTokenBucket(() => now);
    await bucket.consume('k', 1, policy2);
    await bucket.consume('k', 1, policy2);
    expect((await bucket.consume('k', 1, policy2)).allowed).toBe(false);
    now = 2; // 2ms at 1 token/ms
    expect((await bucket.consume('k', 1, policy2)).allowed).toBe(true);
  });

  it('isolates keys', async () => {
    const bucket = new InMemoryTokenBucket();
    expect((await bucket.consume('a', 1, policy1)).allowed).toBe(true);
    expect((await bucket.consume('a', 1, policy1)).allowed).toBe(false);
    expect((await bucket.consume('b', 1, policy1)).allowed).toBe(true);
  });

  it('supports weighted cost', async () => {
    const bucket = new InMemoryTokenBucket();
    expect((await bucket.consume('k', 8, policy10)).allowed).toBe(true);
    expect((await bucket.consume('k', 5, policy10)).allowed).toBe(false);
  });
});

describe('RedisTokenBucket', () => {
  it('fails open and reports the error when Redis throws', async () => {
    const errors: unknown[] = [];
    const bucket = new RedisTokenBucket(
      { eval: async () => { throw new Error('redis down'); } },
      (error) => errors.push(error),
    );
    const decision = await bucket.consume('k', 1, policy2);
    expect(decision.allowed).toBe(true);
    expect(errors).toHaveLength(1);
  });

  it('maps the lua reply', async () => {
    const bucket = new RedisTokenBucket(
      { eval: async () => [0, '0.5'] },
    );
    const decision = await bucket.consume('k', 1, policy2);
    expect(decision.allowed).toBe(false);
    expect(decision.remaining).toBe(0);
    expect(decision.retryAfterMs).toBeGreaterThan(0);
  });
});
