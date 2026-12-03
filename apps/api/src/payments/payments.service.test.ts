import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { PostgresLedger, type SqlPool } from '@gateway/ledger';
import { MockPaymentProvider, hmacSha512Hex, stableStringify } from '@gateway/payments';
import { PaymentService } from './payments.service';

loadDotenv({ path: ['.env', '../../.env'] });

const url = process.env.DATABASE_URL;
const secret = 'test-ipn-secret';

if (!url) {
  describe.skip('PaymentService (DATABASE_URL not set)', () => {
    it('skipped', () => {});
  });
} else {
  const pool = new Pool({ connectionString: url, max: 5 });
  const ledger = new PostgresLedger(pool as unknown as SqlPool);
  const provider = new MockPaymentProvider(secret);
  const payments = new PaymentService({ pool }, ledger, provider);

  const createdUsers: string[] = [];

  async function createUser(): Promise<string> {
    const userId = `user_${randomUUID()}`;
    createdUsers.push(userId);
    await pool.query(
      `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, false)`,
      [userId, 'Pay Test', `${userId}@test.local`],
    );
    return userId;
  }

  function signedIpn(input: {
    intentId: string;
    priceAmount: string;
    status: string;
    paymentId?: string;
    /** Provider-side timestamps; omitted means "provider sent none" (the legacy payloads). */
    createdAt?: string;
    updatedAt?: string;
  }): { body: Buffer; signature: string } {
    const payload = {
      payment_id: input.paymentId ?? `pay_${randomUUID()}`,
      order_id: input.intentId,
      price_amount: input.priceAmount,
      price_currency: 'usd',
      payment_status: input.status,
      ...(input.createdAt ? { created_at: input.createdAt } : {}),
      ...(input.updatedAt ? { updated_at: input.updatedAt } : {}),
    };
    return {
      body: Buffer.from(JSON.stringify(payload)),
      signature: hmacSha512Hex(secret, stableStringify(payload)),
    };
  }

  afterAll(async () => {
    // Events have no FK to users, so remove them before the cascade drops intents and credits.
    if (createdUsers.length) {
      await pool.query(
        `DELETE FROM payment_events
          WHERE payment_intent_id IN (SELECT id FROM payment_intents WHERE user_id = ANY($1::text[]))`,
        [createdUsers],
      );
      await pool.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [createdUsers]);
    }
    await pool.end();
  });

  describe('invoice failure handling', () => {
    it('marks the intent failed and returns 502 when the provider rejects the invoice', async () => {
      const userId = await createUser();
      const failing = {
        id: 'flaky',
        environment: 'sandbox' as const,
        createInvoice: async () => {
          throw new Error('403 INVALID_API_KEY');
        },
        verifyIpn: () => true,
        normalizeEvent: () => ({}) as never,
      };
      const service = new PaymentService({ pool }, ledger, failing as never);

      await expect(service.createIntent(userId, '5')).rejects.toMatchObject({
        code: 'provider_unavailable',
        httpStatus: 502,
      });
      const rows = await pool.query(
        `SELECT status FROM payment_intents WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [userId],
      );
      expect(rows.rows[0].status).toBe('failed');
    });
  });

  describe('live-payment interlock', () => {
    const liveProvider = {
      id: 'nowpayments',
      environment: 'live' as const,
      createInvoice: async () => ({
        id: `inv_live_${randomUUID()}`,
        amountMicro: 5_000_000n,
        payAddress: '',
        expiresAt: 'x',
      }),
      verifyIpn: () => true,
      normalizeEvent: () => ({}) as never,
    };

    it('refuses to create live invoices unless explicitly allowed', async () => {
      const userId = await createUser();
      const service = new PaymentService({ pool }, ledger, liveProvider as never, undefined, false);
      await expect(service.createIntent(userId, '5')).rejects.toMatchObject({ code: 'forbidden' });
      const rows = await pool.query(`SELECT 1 FROM payment_intents WHERE user_id = $1`, [userId]);
      expect(rows.rows).toHaveLength(0);
    });

    it('creates the intent when live payments are allowed', async () => {
      const userId = await createUser();
      const service = new PaymentService({ pool }, ledger, liveProvider as never, undefined, true);
      const intent = await service.createIntent(userId, '5');
      expect(intent.provider).toBe('nowpayments');
      expect(intent.externalId).toMatch(/^inv_live_/);
    });
  });

  describe('PaymentService', () => {
    it('creates a pending intent and an invoice', async () => {
      const userId = await createUser();
      const intent = await payments.createIntent(userId, '5');

      expect(intent.amountMicro).toBe('5000000');
      expect(intent.provider).toBe('mock-payments');
      expect(intent.externalId).toMatch(/^mock_inv_/);

      const row = await pool.query(`SELECT status FROM payment_intents WHERE id = $1`, [intent.intentId]);
      expect(row.rows[0].status).toBe('pending');
    });

    it('credits a valid IPN exactly once', async () => {
      const userId = await createUser();
      const intent = await payments.createIntent(userId, '5');
      const { body, signature } = signedIpn({ intentId: intent.intentId, priceAmount: '5.000000', status: 'finished' });

      const first = await payments.handleIpn(body, signature);
      expect(first).toMatchObject({ credited: true, duplicate: false, amountMicro: '5000000' });
      expect((await ledger.balance(userId)).availableMicro).toBe(5_000_000n);

      const replay = await payments.handleIpn(body, signature);
      expect(replay).toEqual({ credited: false, duplicate: true });
      expect((await ledger.balance(userId)).availableMicro).toBe(5_000_000n);

      const events = await pool.query(`SELECT status FROM payment_events WHERE payment_intent_id = $1`, [intent.intentId]);
      expect(events.rows).toHaveLength(1);
      expect(events.rows[0].status).toBe('credited');

      const audit = await pool.query(`SELECT action FROM audit_log WHERE target = $1`, [userId]);
      expect(audit.rows.map((row) => row.action)).toContain('payment.credited');
    });

    it('routes an amount mismatch to review without crediting', async () => {
      const userId = await createUser();
      const intent = await payments.createIntent(userId, '5');
      const { body, signature } = signedIpn({ intentId: intent.intentId, priceAmount: '4.000000', status: 'finished' });

      const result = await payments.handleIpn(body, signature);
      expect(result).toMatchObject({ credited: false, review: true });
      expect((await ledger.balance(userId)).availableMicro).toBe(0n);

      const audit = await pool.query(`SELECT action FROM audit_log WHERE target = $1`, [userId]);
      expect(audit.rows.map((row) => row.action)).toContain('payment.amount_mismatch');
    });

    it('rejects a forged signature', async () => {
      const userId = await createUser();
      const intent = await payments.createIntent(userId, '5');
      const { body } = signedIpn({ intentId: intent.intentId, priceAmount: '5.000000', status: 'finished' });

      await expect(payments.handleIpn(body, 'deadbeef')).rejects.toMatchObject({
        code: 'payment_signature_invalid',
      });
      expect((await ledger.balance(userId)).availableMicro).toBe(0n);
    });

    it('does not credit a non-terminal status', async () => {
      const userId = await createUser();
      const intent = await payments.createIntent(userId, '5');
      const { body, signature } = signedIpn({ intentId: intent.intentId, priceAmount: '5.000000', status: 'waiting' });

      const result = await payments.handleIpn(body, signature);
      expect(result.credited).toBe(false);
      expect((await ledger.balance(userId)).availableMicro).toBe(0n);
    });
  });

  // TD-31: the HMAC proves the payload is the provider's, not that it is fresh.
  describe('IPN replay window', () => {
    const now = Date.now();
    const iso = (secondsAgo: number) => new Date(now - secondsAgo * 1_000).toISOString();

    it('accepts a fresh event and credits once', async () => {
      const userId = await createUser();
      const intent = await payments.createIntent(userId, '5');
      const { body, signature } = signedIpn({
        intentId: intent.intentId,
        priceAmount: '5.000000',
        status: 'finished',
        createdAt: iso(120),
        updatedAt: iso(30),
      });

      await expect(payments.handleIpn(body, signature)).resolves.toMatchObject({
        credited: true,
        amountMicro: '5000000',
      });
      expect((await ledger.balance(userId)).availableMicro).toBe(5_000_000n);
    });

    it('rejects a stale event before crediting, with a clear error', async () => {
      const userId = await createUser();
      const intent = await payments.createIntent(userId, '5');
      const { body, signature } = signedIpn({
        intentId: intent.intentId,
        priceAmount: '5.000000',
        status: 'finished',
        createdAt: iso(9_000),
        updatedAt: iso(8_000),
      });

      await expect(payments.handleIpn(body, signature)).rejects.toMatchObject({
        code: 'invalid_request',
        details: { maxAgeSeconds: 3_600 },
      });
      expect((await ledger.balance(userId)).availableMicro).toBe(0n);
      const events = await pool.query(
        `SELECT 1 FROM payment_events WHERE payment_intent_id = $1`,
        [intent.intentId],
      );
      expect(events.rows).toHaveLength(0);
    });

    it('honours the configured window and the 0 (disabled) escape hatch', async () => {
      const userId = await createUser();
      const intent = await payments.createIntent(userId, '5');
      const twoMinutesOld = {
        intentId: intent.intentId,
        priceAmount: '5.000000',
        status: 'finished',
        createdAt: iso(120),
        updatedAt: iso(120),
      };
      const strict = new PaymentService({ pool }, ledger, provider, {
        get: async () => ({ minTopupMicro: '1000000', ipnMaxAgeSeconds: 60 }),
      });
      const stale = signedIpn(twoMinutesOld);
      await expect(strict.handleIpn(stale.body, stale.signature)).rejects.toMatchObject({
        code: 'invalid_request',
        details: { ageSeconds: 120, maxAgeSeconds: 60 },
      });

      const disabled = new PaymentService({ pool }, ledger, provider, {
        get: async () => ({ minTopupMicro: '1000000', ipnMaxAgeSeconds: 0 }),
      });
      const lenient = signedIpn(twoMinutesOld);
      await expect(disabled.handleIpn(lenient.body, lenient.signature)).resolves.toMatchObject({
        credited: true,
      });
    });

    it('accepts a payload without timestamps (provider compatibility)', async () => {
      const userId = await createUser();
      const intent = await payments.createIntent(userId, '5');
      const { body, signature } = signedIpn({
        intentId: intent.intentId,
        priceAmount: '5.000000',
        status: 'finished',
      });

      await expect(payments.handleIpn(body, signature)).resolves.toMatchObject({ credited: true });
    });

    it('still rejects an exact replay through the unique event id', async () => {
      const userId = await createUser();
      const intent = await payments.createIntent(userId, '5');
      const { body, signature } = signedIpn({
        intentId: intent.intentId,
        priceAmount: '5.000000',
        status: 'finished',
        createdAt: iso(60),
        updatedAt: iso(30),
      });

      await expect(payments.handleIpn(body, signature)).resolves.toMatchObject({ credited: true });
      await expect(payments.handleIpn(body, signature)).resolves.toEqual({
        credited: false,
        duplicate: true,
      });
      expect((await ledger.balance(userId)).availableMicro).toBe(5_000_000n);
    });
  });
}
