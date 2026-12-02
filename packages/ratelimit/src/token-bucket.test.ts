import { describe, expect, it } from 'vitest';
import { InMemoryTokenBucket, RedisTokenBucket } from './token-bucket';

describe('InMemoryTokenBucket', () => {
  it('allows the burst then rejects', async () => {
    const bucket = new InMemoryTokenBucket({ burst: 3, perMinute: 60 });
    expect((await bucket.consume('key_1')).allowed).toBe(true);
    expect((await bucket.consume('key_1')).allowed).toBe(true);
    expect((await bucket.consume('key_1')).allowed).toBe(true);
    const denied = await bucket.consume('key_1');
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBeGreaterThan(0);
  });

  it('refills over time', async () => {
    let now = 0;
    const bucket = new InMemoryTokenBucket({ burst: 2, perMinute: 60_000 }, () => now);
    await bucket.consume('k');
    await bucket.consume('k');
    expect((await bucket.consume('k')).allowed).toBe(false);
    now = 2; // 2ms at 1 token/ms
    expect((await bucket.consume('k')).allowed).toBe(true);
  });

  it('isolates keys', async () => {
    const bucket = new InMemoryTokenBucket({ burst: 1, perMinute: 1 });
    expect((await bucket.consume('a')).allowed).toBe(true);
    expect((await bucket.consume('a')).allowed).toBe(false);
    expect((await bucket.consume('b')).allowed).toBe(true);
  });

  it('supports weighted cost', async () => {
    const bucket = new InMemoryTokenBucket({ burst: 10, perMinute: 1 });
    expect((await bucket.consume('k', 8)).allowed).toBe(true);
    expect((await bucket.consume('k', 5)).allowed).toBe(false);
  });
});

describe('RedisTokenBucket', () => {
  it('fails open and reports the error when Redis throws', async () => {
    const errors: unknown[] = [];
    const bucket = new RedisTokenBucket(
      { eval: async () => { throw new Error('redis down'); } },
      { burst: 1, perMinute: 1 },
      (error) => errors.push(error),
    );
    const decision = await bucket.consume('k');
    expect(decision.allowed).toBe(true);
    expect(errors).toHaveLength(1);
  });

  it('maps the lua reply', async () => {
    const bucket = new RedisTokenBucket(
      { eval: async () => [0, '0.5'] },
      { burst: 2, perMinute: 60_000 },
    );
    const decision = await bucket.consume('k');
    expect(decision.allowed).toBe(false);
    expect(decision.remaining).toBe(0);
    expect(decision.retryAfterMs).toBeGreaterThan(0);
  });
});
