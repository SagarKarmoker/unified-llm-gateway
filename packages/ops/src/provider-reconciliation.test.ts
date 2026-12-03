import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { PostgresLedger, type SqlPool } from '@gateway/ledger';
import type { NormalizedPaymentEvent, PaymentProviderPort } from '@gateway/payments';
import { ProviderReconciliationService } from './provider-reconciliation';

loadDotenv({ path: ['.env', '../../.env'] });

const url = process.env.DATABASE_URL;

if (!url) {
  describe.skip('ProviderReconciliation (DATABASE_URL not set)', () => {
    it('skipped', () => {});
  });
} else {
  const pool = new Pool({ connectionString: url, max: 5 });
  const ledger = new PostgresLedger(pool as unknown as SqlPool);

  function providerWith(payment: { status: string; paidMicro: bigint }): PaymentProviderPort {
    return {
      id: 'stub',
      createInvoice: async () => ({ id: 'x', amountMicro: 0n, payAddress: '', expiresAt: '' }),
      verifyIpn: () => true,
      normalizeEvent: () => ({}) as NormalizedPaymentEvent,
      getPayment: async () => payment,
    };
  }

  const created = { users: [] as string[], events: [] as string[] };

  async function createUser(): Promise<string> {
    const userId = `user_${randomUUID()}`;
    created.users.push(userId);
    await pool.query(
      `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, false)`,
      [userId, 'Recon', `${userId}@test.local`],
    );
    return userId;
  }

  async function seedCreditedEvent(input: {
    eventId: string;
    userId: string;
    amountMicro: bigint;
  }): Promise<void> {
    const intentId = `intent_${randomUUID()}`;
    created.events.push(input.eventId);
    await pool.query(
      `INSERT INTO payment_intents (id, user_id, amount_micro, status) VALUES ($1, $2, $3, 'finished')`,
      [intentId, input.userId, input.amountMicro.toString()],
    );
    await pool.query(
      `INSERT INTO payment_events (id, payment_intent_id, status, raw_payload)
       VALUES ($1, $2, 'credited', '{}'::jsonb)`,
      [input.eventId, intentId],
    );
    await ledger.credit({
      userId: input.userId,
      amountMicro: input.amountMicro,
      source: 'topup',
      ref: `ipn:${input.eventId}`,
    });
  }

  afterAll(async () => {
    if (created.events.length) {
      await pool.query(`DELETE FROM payment_events WHERE id = ANY($1::text[])`, [created.events]);
    }
    if (created.users.length) {
      await pool.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [created.users]);
    }
    await pool.end();
  });

  describe('ProviderReconciliationService', () => {
    it('reports no mismatch when provider data agrees', async () => {
      const userId = await createUser();
      const paymentId = String(Date.now()) + Math.floor(Math.random() * 1000);
      const eventId = `${paymentId}:finished`;
      await seedCreditedEvent({ eventId, userId, amountMicro: 5_000_000n });

      const service = new ProviderReconciliationService({ pool }, providerWith({ status: 'finished', paidMicro: 5_000_000n }));
      const report = await service.run(500);

      expect(report.supported).toBe(true);
      expect(report.mismatches.find((m) => m.eventId === eventId)).toBeUndefined();
    });

    it('detects an amount mismatch against the provider', async () => {
      const userId = await createUser();
      const paymentId = String(Date.now()) + Math.floor(Math.random() * 1000);
      const eventId = `${paymentId}:finished`;
      await seedCreditedEvent({ eventId, userId, amountMicro: 5_000_000n });

      const service = new ProviderReconciliationService({ pool }, providerWith({ status: 'finished', paidMicro: 4_000_000n }));
      const report = await service.run(500);

      const mismatch = report.mismatches.find((m) => m.eventId === eventId);
      expect(mismatch).toMatchObject({ reason: 'amount', providerPaidMicro: '4000000', ledgerMicro: '5000000' });
    });

    it('detects a credited event the provider says failed', async () => {
      const userId = await createUser();
      const paymentId = String(Date.now()) + Math.floor(Math.random() * 1000);
      const eventId = `${paymentId}:finished`;
      await seedCreditedEvent({ eventId, userId, amountMicro: 5_000_000n });

      const service = new ProviderReconciliationService({ pool }, providerWith({ status: 'failed', paidMicro: 0n }));
      const report = await service.run(500);
      expect(report.mismatches.find((m) => m.eventId === eventId)?.reason).toBe('status');
    });

    it('detects a paid event we never credited', async () => {
      const paymentId = String(Date.now()) + Math.floor(Math.random() * 1000);
      const eventId = `${paymentId}:waiting`;
      const intentId = `intent_${randomUUID()}`;
      const userId = await createUser();
      created.events.push(eventId);
      await pool.query(
        `INSERT INTO payment_intents (id, user_id, amount_micro, status) VALUES ($1, $2, 5000000, 'pending')`,
        [intentId, userId],
      );
      await pool.query(
        `INSERT INTO payment_events (id, payment_intent_id, status, raw_payload)
         VALUES ($1, $2, 'waiting', '{}'::jsonb)`,
        [eventId, intentId],
      );

      const service = new ProviderReconciliationService({ pool }, providerWith({ status: 'finished', paidMicro: 5_000_000n }));
      const report = await service.run(500);
      expect(report.mismatches.find((m) => m.eventId === eventId)?.reason).toBe('missing_credit');
    });

    it('reports unsupported when the provider has no status lookup', async () => {
      const service = new ProviderReconciliationService({ pool }, providerWith({ status: 'finished', paidMicro: 0n }));
      const report = await new ProviderReconciliationService({ pool }, {
        ...providerWith({ status: 'finished', paidMicro: 0n }),
        getPayment: undefined,
      }).run(10);
      expect(report.supported).toBe(false);
      expect(report.mismatches).toHaveLength(0);
      expect(report.skipped).toBe(0);
      expect(service).toBeDefined();
    });

    it('skips synthetic refs instead of reporting provider 404s (TD-34)', async () => {
      const userId = await createUser();
      const syntheticEventId = `evt_${randomUUID()}:finished`;
      const mockEventId = `pay_${randomUUID()}:finished`;
      await seedCreditedEvent({ eventId: syntheticEventId, userId, amountMicro: 5_000_000n });
      await seedCreditedEvent({ eventId: mockEventId, userId, amountMicro: 5_000_000n });

      const paymentId = String(Date.now()) + Math.floor(Math.random() * 1000);
      const realEventId = `${paymentId}:finished`;
      await seedCreditedEvent({ eventId: realEventId, userId, amountMicro: 5_000_000n });

      const lookedUp: string[] = [];
      const service = new ProviderReconciliationService({ pool }, {
        ...providerWith({ status: 'finished', paidMicro: 5_000_000n }),
        getPayment: async (id: string) => {
          lookedUp.push(id);
          // A real provider answers 404 for an id it never issued; the report must never ask.
          if (id === syntheticEventId.split(':')[0]) throw new Error('404 not found');
          return { status: 'finished', paidMicro: 5_000_000n };
        },
      });

      const report = await service.run(500);

      expect(lookedUp).toContain(paymentId);
      expect(lookedUp).not.toContain(syntheticEventId.split(':')[0]);
      expect(lookedUp).not.toContain(mockEventId.split(':')[0]);
      expect(report.skipped).toBeGreaterThanOrEqual(2);
      expect(report.lookupErrors.find((entry) => entry.eventId === syntheticEventId)).toBeUndefined();
      expect(report.mismatches.find((entry) => entry.eventId === syntheticEventId)).toBeUndefined();
      expect(report.mismatches.find((entry) => entry.eventId === mockEventId)).toBeUndefined();
      expect(report.mismatches.find((entry) => entry.eventId === realEventId)).toBeUndefined();
    });

    it('still reports a provider lookup error for a real payment id', async () => {
      const userId = await createUser();
      const paymentId = String(Date.now()) + Math.floor(Math.random() * 1000);
      const eventId = `${paymentId}:finished`;
      await seedCreditedEvent({ eventId, userId, amountMicro: 5_000_000n });

      const service = new ProviderReconciliationService({ pool }, {
        ...providerWith({ status: 'finished', paidMicro: 5_000_000n }),
        getPayment: async () => {
          throw new Error('404 not found');
        },
      });

      const report = await service.run(500);
      expect(report.lookupErrors.find((entry) => entry.eventId === eventId)?.error).toMatch(/404/);
    });
  });
}
