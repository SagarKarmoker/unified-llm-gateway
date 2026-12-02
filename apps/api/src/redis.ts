import Redis from 'ioredis';

/**
 * One shared Redis connection wrapper.
 *
 * Lives in a class so Nest can call `onApplicationShutdown` (a bare ioredis client cannot be a
 * lifecycle provider). `ping` is used by the readiness probe and is bounded so a wedged Redis
 * cannot stall probes.
 */
export class RedisConnection {
  readonly client: Redis;

  constructor(url: string) {
    this.client = new Redis(url, {
      maxRetriesPerRequest: 1,
      lazyConnect: true,
    });
  }

  async ping(timeoutMs = 500): Promise<boolean> {
    try {
      // lazyConnect means the first command triggers the dial; queue the ping behind it.
      if (this.client.status === 'wait') this.client.connect().catch(() => undefined);
      const result = await Promise.race([
        this.client.ping(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('redis ping timeout')), timeoutMs).unref(),
        ),
      ]);
      return result === 'PONG';
    } catch {
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }
}
