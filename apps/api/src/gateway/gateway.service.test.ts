import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { GatewayError } from '@gateway/contracts';
import { PostgresLedger, type SqlPool } from '@gateway/ledger';
import { CircuitBreaker, MockProvider, ProviderRegistry, type LlmProvider } from '@gateway/providers';
import { GatewayService } from './gateway.service';

loadDotenv({ path: ['.env', '../../.env'] });

const url = process.env.DATABASE_URL;

if (!url) {
  describe.skip('GatewayService (DATABASE_URL not set)', () => {
    it('skipped', () => {});
  });
} else {
  const pool = new Pool({ connectionString: url, max: 10 });
  const ledger = new PostgresLedger(pool as unknown as SqlPool);

  class FailingProvider implements LlmProvider {
    readonly id: string = 'failing';
    supports(modelId: string): boolean {
      return modelId.startsWith('failing/');
    }
    mapModel(modelId: string): string {
      return modelId;
    }
    async chat(): Promise<never> {
      throw new Error('upstream exploded');
    }
    async *streamChat(): AsyncIterable<never> {
      throw new Error('upstream exploded');
    }
    async health() {
      return { providerId: this.id, healthy: false, checkedAt: new Date().toISOString() };
    }
    estimateCostMicro(): bigint {
      return 100n;
    }
  }

  class RecoveringProvider implements LlmProvider {
    readonly id: string = 'recovering';
    readonly requiresPricing: boolean = false;
    supports(modelId: string): boolean {
      return modelId === 'failover/model';
    }
    mapModel(modelId: string): string {
      return modelId;
    }
    async chat(): Promise<never> {
      return { id: 'x', model: 'failover/model', provider: this.id, content: 'recovered', finishReason: 'stop', usage: { promptTokens: 1, completionTokens: 1 } } as never;
    }
    async *streamChat() {
      yield { id: 'x', delta: 'recovered', done: false } as never;
      yield { id: 'x', delta: '', done: true, finishReason: 'stop', usage: { promptTokens: 1, completionTokens: 1 } } as never;
    }
    async health() {
      return { providerId: this.id, healthy: true, checkedAt: new Date().toISOString() };
    }
    estimateCostMicro(): bigint {
      return 10n;
    }
  }

  class AliasFailingProvider extends FailingProvider {
    override readonly id = 'alias-failing';
    override supports(modelId: string): boolean {
      return modelId === 'failover/model';
    }
  }

  class PricedProvider extends RecoveringProvider {
    override readonly id = 'priced';
    override readonly requiresPricing = true;
    override supports(modelId: string): boolean {
      return modelId === 'priced/model';
    }
  }

  const breaker = new CircuitBreaker({ failureThreshold: 5, cooldownMs: 60_000 });
  const registry = new ProviderRegistry()
    .register(new MockProvider())
    .register(new FailingProvider())
    .register(new AliasFailingProvider())
    .register(new RecoveringProvider())
    .register(new PricedProvider());
  const service = new GatewayService(ledger, registry, { pool }, 1000, 5_000, breaker);

  async function createFundedUser(usdMicro: bigint): Promise<string> {
    const userId = `user_${randomUUID()}`;
    await pool.query(
      `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, false)`,
      [userId, 'Gateway Test', `${userId}@test.local`],
    );
    if (usdMicro > 0n) {
      await ledger.credit({ userId, amountMicro: usdMicro, source: 'topup', ref: 'test_topup' });
    }
    return userId;
  }

  const request = {
    model: 'mock/echo',
    messages: [{ role: 'user' as const, content: 'hello' }],
    stream: false,
  };

  afterAll(async () => {
    await pool.end();
  });

  describe('GatewayService', () => {
    it('charges the settled price and records usage + audit', async () => {
      const userId = await createFundedUser(1_000_000n);
      const requestId = `req_${randomUUID()}`;

      const result = await service.complete({
        userId,
        apiKeyId: 'key_test',
        requestId,
        request,
      });

      expect(result.chargedMicro).toBeGreaterThan(0n);
      expect(result.completion.content).toBe('mock response to: hello');

      const balance = await ledger.balance(userId);
      expect(balance.availableMicro).toBe(1_000_000n - result.chargedMicro);
      expect(balance.reservedMicro).toBe(0n);
      expect(await ledger.checkInvariant(userId)).toBe(true);

      const usage = await pool.query(`SELECT * FROM usage_records WHERE request_id = $1`, [requestId]);
      expect(usage.rows).toHaveLength(1);
      expect(usage.rows[0].price_micro).toBe(result.chargedMicro.toString());

      const audit = await pool.query(`SELECT * FROM audit_log WHERE target = $1`, [requestId]);
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0].action).toBe('chat.completion');
    });

    it('rejects with 402 and never calls the provider when funds are short', async () => {
      const userId = await createFundedUser(1n);
      const requestId = `req_${randomUUID()}`;

      await expect(
        service.complete({ userId, apiKeyId: 'key_test', requestId, request }),
      ).rejects.toMatchObject({ code: 'insufficient_credits', httpStatus: 402 });

      expect((await ledger.balance(userId)).reservedMicro).toBe(0n);
      const usage = await pool.query(`SELECT 1 FROM usage_records WHERE request_id = $1`, [requestId]);
      expect(usage.rows).toHaveLength(0);
    });

    it('releases the hold when the provider fails', async () => {
      const userId = await createFundedUser(1_000_000n);
      const requestId = `req_${randomUUID()}`;

      await expect(
        service.complete({
          userId,
          apiKeyId: 'key_test',
          requestId,
          request: { ...request, model: 'failing/model' },
        }),
      ).rejects.toBeInstanceOf(GatewayError);

      expect(await ledger.balance(userId)).toEqual({
        availableMicro: 1_000_000n,
        reservedMicro: 0n,
      });
    });

    it('rejects a replayed request id without charging twice', async () => {
      const userId = await createFundedUser(1_000_000n);
      const requestId = `req_${randomUUID()}`;

      const first = await service.complete({ userId, apiKeyId: 'key_test', requestId, request });
      await expect(
        service.complete({ userId, apiKeyId: 'key_test', requestId, request }),
      ).rejects.toMatchObject({ code: 'invalid_request' });

      expect((await ledger.balance(userId)).availableMicro).toBe(1_000_000n - first.chargedMicro);
      expect(await ledger.checkInvariant(userId)).toBe(true);
    });

    it('streams, charges once, and records the completion', async () => {
      const userId = await createFundedUser(1_000_000n);
      const requestId = `req_${randomUUID()}`;
      const chunks: string[] = [];

      const result = await service.stream(
        { userId, apiKeyId: 'key_test', requestId, request: { ...request, stream: true } },
        (chunk) => chunks.push(chunk.delta),
      );

      expect(result.aborted).toBe(false);
      expect(chunks.join('')).toBe('mock response to: hello');
      expect(result.chargedMicro).toBeGreaterThan(0n);

      const balance = await ledger.balance(userId);
      expect(balance.reservedMicro).toBe(0n);
      expect(balance.availableMicro).toBe(1_000_000n - result.chargedMicro);
      expect(await ledger.checkInvariant(userId)).toBe(true);

      const usage = await pool.query(`SELECT * FROM usage_records WHERE request_id = $1`, [requestId]);
      expect(usage.rows).toHaveLength(1);
      const audit = await pool.query(`SELECT action FROM audit_log WHERE target = $1`, [requestId]);
      expect(audit.rows[0].action).toBe('chat.completion');
    });

    it('settles delivered tokens only when the client aborts', async () => {
      const userId = await createFundedUser(1_000_000n);
      const requestId = `req_${randomUUID()}`;
      const controller = new AbortController();
      let delivered = '';

      const result = await service.stream(
        {
          userId,
          apiKeyId: 'key_test',
          requestId,
          request: { ...request, stream: true },
          signal: controller.signal,
        },
        (chunk) => {
          delivered += chunk.delta;
          controller.abort();
        },
      );

      expect(result.aborted).toBe(true);
      expect(delivered.length).toBeGreaterThan(0);
      expect(result.completion.content).toBe(delivered);
      expect(result.chargedMicro).toBeGreaterThan(0n);

      const balance = await ledger.balance(userId);
      expect(balance.reservedMicro).toBe(0n);
      expect(await ledger.checkInvariant(userId)).toBe(true);
      const audit = await pool.query(`SELECT action FROM audit_log WHERE target = $1`, [requestId]);
      expect(audit.rows[0].action).toBe('chat.completion.aborted');
    });

    it('releases the hold when streaming fails before the first chunk', async () => {
      const userId = await createFundedUser(1_000_000n);
      const requestId = `req_${randomUUID()}`;

      await expect(
        service.stream(
          {
            userId,
            apiKeyId: 'key_test',
            requestId,
            request: { ...request, model: 'failing/model', stream: true },
          },
          () => undefined,
        ),
      ).rejects.toMatchObject({ code: 'provider_unavailable' });

      expect(await ledger.balance(userId)).toEqual({
        availableMicro: 1_000_000n,
        reservedMicro: 0n,
      });
    });

    it('fails over to the next provider before charging', async () => {
      const userId = await createFundedUser(1_000_000n);
      const requestId = `req_${randomUUID()}`;

      const result = await service.complete({
        userId,
        apiKeyId: 'key_test',
        requestId,
        request: { ...request, model: 'failover/model' },
      });

      expect(result.provider).toBe('recovering');
      expect(result.chargedMicro).toBeGreaterThan(0n);
      expect((await ledger.balance(userId)).reservedMicro).toBe(0n);
      expect(await ledger.checkInvariant(userId)).toBe(true);
    });

    it('opens the circuit for a provider that keeps failing', async () => {
      const userId = await createFundedUser(1_000_000n);
      for (let i = 0; i < 5; i += 1) {
        await expect(
          service.complete({
            userId,
            apiKeyId: 'key_test',
            requestId: `req_fail_${i}_${randomUUID()}`,
            request: { ...request, model: 'failing/model' },
          }),
        ).rejects.toMatchObject({ code: 'provider_unavailable' });
      }
      expect(breaker.canAttempt('failing')).toBe(false);
      expect(await ledger.balance(userId)).toEqual({ availableMicro: 1_000_000n, reservedMicro: 0n });
    });

    it('refuses to serve an adapter-priced model without a pricing rule', async () => {
      const userId = await createFundedUser(1_000_000n);
      const requestId = `req_${randomUUID()}`;
      const withoutRule = new GatewayService(ledger, registry, { pool }, 1000, 5_000, breaker, {
        marginBps: async () => 1000,
        costMicro: async (_model, _usage, fallback) => fallback(_usage),
        hasRule: async () => false,
      });

      await expect(
        withoutRule.complete({
          userId,
          apiKeyId: 'key_test',
          requestId,
          request: { ...request, model: 'priced/model' },
        }),
      ).rejects.toMatchObject({ code: 'pricing_not_configured', httpStatus: 503 });

      // Nothing was reserved, so the balance is untouched.
      expect(await ledger.balance(userId)).toEqual({ availableMicro: 1_000_000n, reservedMicro: 0n });
    });

    it('bills a priced model from the rule', async () => {
      const userId = await createFundedUser(1_000_000n);
      const requestId = `req_${randomUUID()}`;
      const withRule = new GatewayService(ledger, registry, { pool }, 1000, 5_000, breaker, {
        marginBps: async () => 1000,
        costMicro: async () => 500n,
        hasRule: async () => true,
      });

      const result = await withRule.complete({
        userId,
        apiKeyId: 'key_test',
        requestId,
        request: { ...request, model: 'priced/model' },
      });
      expect(result.chargedMicro).toBe(550n); // 500 cost + 10% margin
      expect(await ledger.checkInvariant(userId)).toBe(true);
    });

    it('charges the overage instead of silently capping at the hold (TD-7)', async () => {
      const userId = await createFundedUser(1_000_000n);
      const requestId = `req_${randomUUID()}`;

      // max_tokens=1 makes the hold tiny while the mock reply is longer than budgeted.
      const result = await service.complete({
        userId,
        apiKeyId: 'key_test',
        requestId,
        request: { ...request, max_tokens: 1 },
      });

      const usage = await pool.query(`SELECT price_micro FROM usage_records WHERE request_id = $1`, [
        requestId,
      ]);
      const fullPrice = BigInt(usage.rows[0].price_micro as string);
      const reserve = await pool.query(
        `SELECT amount_micro FROM ledger_entries WHERE user_id = $1 AND kind = 'reserve'`,
        [userId],
      );
      const reserved = BigInt(reserve.rows[0].amount_micro as string);

      // The scenario is only meaningful if the hold really was underestimated…
      expect(reserved).toBeLessThan(fullPrice);
      // …and the client is now billed the whole price, out of the balance, never below zero.
      expect(result.chargedMicro).toBe(fullPrice);
      expect(await ledger.balance(userId)).toEqual({
        availableMicro: 1_000_000n - fullPrice,
        reservedMicro: 0n,
      });
      expect(await ledger.checkInvariant(userId)).toBe(true);
    });
  });
}
