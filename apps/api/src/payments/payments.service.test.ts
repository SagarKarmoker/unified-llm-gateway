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

  async function createUser(): Promise<string> {
    const userId = `user_${randomUUID()}`;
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
  }): { body: Buffer; signature: string } {
    const payload = {
      payment_id: input.paymentId ?? `pay_${randomUUID()}`,
      order_id: input.intentId,
      price_amount: input.priceAmount,
      price_currency: 'usd',
      payment_status: input.status,
    };
    return {
      body: Buffer.from(JSON.stringify(payload)),
      signature: hmacSha512Hex(secret, stableStringify(payload)),
    };
  }

  afterAll(async () => {
    await pool.end();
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
}
