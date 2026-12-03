import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { PostgresLedger, type SqlPool } from '@gateway/ledger';
import { MockProvider, ProviderRegistry } from '@gateway/providers';
import { GatewayService, type PricingPort } from './gateway.service';

/**
 * TD-7: the charge used to be capped at the hold, so an underestimated hold undercharged.
 * These suites exercise the overage path end to end against the real Postgres ledger: the hold is
 * settled, the difference is charged separately, the full price lands in `usage_records`, and an
 * unaffordable difference is collected in part and flagged for review instead of overdrawing.
 */
loadDotenv({ path: ['.env', '../../.env'] });

const url = process.env.DATABASE_URL;

if (!url) {
  describe.skip('GatewayService overage (DATABASE_URL not set)', () => {
    it('skipped', () => {});
  });
} else {
  const pool = new Pool({ connectionString: url, max: 10 });
  const ledger = new PostgresLedger(pool as unknown as SqlPool);
  const registry = new ProviderRegistry().register(new MockProvider());

  /** Hold estimate prices `completionTokens: 1` (max_tokens=1); the real reply is billed higher. */
  const HOLD_PRICE_MICRO = 10n;
  const ACTUAL_PRICE_MICRO = 500_000n;
  const overagePricing: PricingPort = {
    marginBps: async () => 0,
    costMicro: async (_modelId, usage) =>
      usage.completionTokens <= 1 ? HOLD_PRICE_MICRO : ACTUAL_PRICE_MICRO,
    hasRule: async () => true,
  };
  const service = new GatewayService(ledger, registry, { pool }, 0, 5_000, undefined, overagePricing);

  const userIds: string[] = [];
  const requestIds: string[] = [];

  const request = {
    model: 'mock/echo',
    messages: [{ role: 'user' as const, content: 'bill the overage please' }],
    stream: false,
    max_tokens: 1,
  };

  async function createFundedUser(usdMicro: bigint): Promise<string> {
    const userId = `user_${randomUUID()}`;
    userIds.push(userId);
    await pool.query(
      `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, false)`,
      [userId, 'Gateway Overage Test', `${userId}@test.local`],
    );
    await ledger.credit({ userId, amountMicro: usdMicro, source: 'topup', ref: 'test_topup' });
    return userId;
  }

  function newRequestId(): string {
    const requestId = `req_overage_${randomUUID()}`;
    requestIds.push(requestId);
    return requestId;
  }

  async function ledgerRows(userId: string) {
    const result = await pool.query(
      `SELECT kind, amount_micro, ref FROM ledger_entries WHERE user_id = $1 ORDER BY id`,
      [userId],
    );
    return result.rows as { kind: string; amount_micro: string; ref: string }[];
  }

  afterAll(async () => {
    if (requestIds.length > 0) {
      await pool.query(`DELETE FROM audit_log WHERE target = ANY($1::text[])`, [requestIds]);
    }
    if (userIds.length > 0) {
      await pool.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::text[])`, [userIds]);
      await pool.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [userIds]);
    }
    await pool.end();
  });

  describe('GatewayService — overage on the JSON path', () => {
    it('settles the hold, charges the difference and records the full price', async () => {
      const userId = await createFundedUser(1_000_000n);
      const requestId = newRequestId();

      const result = await service.complete({ userId, apiKeyId: 'key_test', requestId, request });

      // The whole price is collected: 10 from the hold, the rest as an overage debit.
      expect(result.chargedMicro).toBe(ACTUAL_PRICE_MICRO);
      expect(await ledger.balance(userId)).toEqual({
        availableMicro: 1_000_000n - ACTUAL_PRICE_MICRO,
        reservedMicro: 0n,
      });
      expect(await ledger.checkInvariant(userId)).toBe(true);

      const rows = await ledgerRows(userId);
      expect(rows.filter((row) => row.kind === 'reserve')).toHaveLength(1);
      const debits = rows.filter((row) => row.kind === 'debit');
      expect(debits).toHaveLength(2);
      expect(debits.map((row) => BigInt(row.amount_micro))).toEqual([HOLD_PRICE_MICRO, ACTUAL_PRICE_MICRO - HOLD_PRICE_MICRO]);
      expect(debits[1]!.ref).toBe(`${requestId}:overage`);

      // Usage carries the full price, not the collected amount.
      const usage = await pool.query(
        `SELECT cost_micro, price_micro FROM usage_records WHERE request_id = $1`,
        [requestId],
      );
      expect(usage.rows).toHaveLength(1);
      expect(BigInt(usage.rows[0].price_micro as string)).toBe(ACTUAL_PRICE_MICRO);
      expect(BigInt(usage.rows[0].cost_micro as string)).toBe(ACTUAL_PRICE_MICRO);

      const audit = await pool.query(`SELECT metadata FROM audit_log WHERE target = $1`, [requestId]);
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0].metadata.priceMicro).toBe(ACTUAL_PRICE_MICRO.toString());
      expect(audit.rows[0].metadata.chargedMicro).toBe(ACTUAL_PRICE_MICRO.toString());
      expect(audit.rows[0].metadata.shortfallMicro).toBeUndefined();
      expect(audit.rows[0].metadata.review).toBeUndefined();
    });

    it('bills the overage once when the same request id is retried', async () => {
      const userId = await createFundedUser(1_000_000n);
      const requestId = newRequestId();

      const first = await service.complete({ userId, apiKeyId: 'key_test', requestId, request });
      await expect(
        service.complete({ userId, apiKeyId: 'key_test', requestId, request }),
      ).rejects.toMatchObject({ code: 'invalid_request' });

      expect(first.chargedMicro).toBe(ACTUAL_PRICE_MICRO);
      expect(await ledger.balance(userId)).toEqual({
        availableMicro: 1_000_000n - ACTUAL_PRICE_MICRO,
        reservedMicro: 0n,
      });
      const overageEntries = (await ledgerRows(userId)).filter(
        (row) => row.ref === `${requestId}:overage`,
      );
      expect(overageEntries).toHaveLength(1);
    });
  });

  describe('GatewayService — overage cannot be covered', () => {
    it('collects what is affordable, never overdraws and flags the row for review', async () => {
      // Enough for the hold plus a little overage, nowhere near the full price.
      const userId = await createFundedUser(10_000n);
      const requestId = newRequestId();

      const result = await service.complete({ userId, apiKeyId: 'key_test', requestId, request });

      // The whole remaining balance is collected, and the balance lands exactly on zero.
      expect(result.chargedMicro).toBe(10_000n);
      expect(await ledger.balance(userId)).toEqual({ availableMicro: 0n, reservedMicro: 0n });
      expect(await ledger.checkInvariant(userId)).toBe(true);

      const rows = await ledgerRows(userId);
      const debits = rows.filter((row) => row.kind === 'debit');
      expect(debits).toHaveLength(2);
      expect(debits.map((row) => BigInt(row.amount_micro))).toEqual([
        HOLD_PRICE_MICRO,
        10_000n - HOLD_PRICE_MICRO,
      ]);

      // The full price is still recorded; only the collection fell short.
      const usage = await pool.query(
        `SELECT cost_micro, price_micro FROM usage_records WHERE request_id = $1`,
        [requestId],
      );
      expect(BigInt(usage.rows[0].price_micro as string)).toBe(ACTUAL_PRICE_MICRO);

      const audit = await pool.query(`SELECT metadata FROM audit_log WHERE target = $1`, [requestId]);
      expect(audit.rows).toHaveLength(1);
      const metadata = audit.rows[0].metadata as Record<string, string>;
      expect(metadata.review).toBe('overage_uncovered');
      expect(metadata.chargedMicro).toBe('10000');
      expect(metadata.priceMicro).toBe(ACTUAL_PRICE_MICRO.toString());
      expect(BigInt(metadata.shortfallMicro!)).toBe(ACTUAL_PRICE_MICRO - 10_000n);
    });
  });

  describe('GatewayService — overage on the stream path', () => {
    it('settles the hold and charges the difference after the terminal chunk', async () => {
      const userId = await createFundedUser(1_000_000n);
      const requestId = newRequestId();
      const chunks: string[] = [];

      const result = await service.stream(
        { userId, apiKeyId: 'key_test', requestId, request: { ...request, stream: true } },
        (chunk) => chunks.push(chunk.delta),
      );

      expect(chunks.join('')).toContain('mock response to');
      expect(result.chargedMicro).toBe(ACTUAL_PRICE_MICRO);
      expect(await ledger.balance(userId)).toEqual({
        availableMicro: 1_000_000n - ACTUAL_PRICE_MICRO,
        reservedMicro: 0n,
      });
      expect(await ledger.checkInvariant(userId)).toBe(true);

      const rows = await ledgerRows(userId);
      const debits = rows.filter((row) => row.kind === 'debit');
      expect(debits).toHaveLength(2);
      expect(debits[1]!.ref).toBe(`${requestId}:overage`);

      const usage = await pool.query(
        `SELECT price_micro FROM usage_records WHERE request_id = $1`,
        [requestId],
      );
      expect(BigInt(usage.rows[0].price_micro as string)).toBe(ACTUAL_PRICE_MICRO);
    });
  });
}
