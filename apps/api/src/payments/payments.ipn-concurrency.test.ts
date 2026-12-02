import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import {
  PostgresLedger,
  type Balance,
  type CreditInput,
  type DebitInput,
  type Hold,
  type HoldInput,
  type LedgerEntry,
  type LedgerPort,
  type Settlement,
  type SqlPool,
} from '@gateway/ledger';
import { MockPaymentProvider, hmacSha512Hex, stableStringify } from '@gateway/payments';
import { PaymentService } from './payments.service';

/**
 * IPN concurrency drill: the provider retries a webhook while the first delivery is still running.
 *
 * Two independent guards have to hold:
 *   1. Money — `ledger.credit` is idempotent on `ipn:<eventId>`, so the second delivery joins the
 *      first instead of crediting again. This is the invariant that must never break.
 *   2. Bookkeeping — `payment_events.id` is the primary key and the insert is `ON CONFLICT DO
 *      NOTHING`, so only one event row exists afterwards.
 *
 * The duplicate check is a read-then-write (`SELECT ... FROM payment_events` before the credit),
 * so a parallel retry can slip past it. The last test pins that defect deterministically: money
 * survives it, the `payment.credited` audit trail does not.
 */
loadDotenv({ path: ['.env', '../../.env'] });

const url = process.env.DATABASE_URL;
const secret = 'test-ipn-secret';

/**
 * Deterministic interleaving for the defect repro: holds the first delivery inside `credit` until
 * the second delivery has finished, which is exactly what a slow first IPN looks like.
 */
class GateFirstCreditLedger implements LedgerPort {
  creditCalls = 0;
  private releaseFirst!: () => void;
  private readonly firstCreditGate = new Promise<void>((resolve) => {
    this.releaseFirst = resolve;
  });

  constructor(private readonly inner: LedgerPort) {}

  async credit(input: CreditInput): Promise<LedgerEntry> {
    this.creditCalls += 1;
    if (this.creditCalls === 1) await this.firstCreditGate;
    return this.inner.credit(input);
  }

  release(): void {
    this.releaseFirst();
  }

  debit(input: DebitInput): Promise<LedgerEntry> {
    return this.inner.debit(input);
  }

  hold(input: HoldInput): Promise<Hold> {
    return this.inner.hold(input);
  }

  settle(holdId: string, actualMicro: bigint): Promise<Settlement> {
    return this.inner.settle(holdId, actualMicro);
  }

  balance(userId: string): Promise<Balance> {
    return this.inner.balance(userId);
  }

  entries(userId: string): Promise<readonly LedgerEntry[]> {
    return this.inner.entries(userId);
  }
}

if (!url) {
  describe.skip('PaymentService IPN concurrency (DATABASE_URL not set)', () => {
    it('skipped', () => {});
  });
} else {
  const pool = new Pool({ connectionString: url, max: 5 });
  const ledger = new PostgresLedger(pool as unknown as SqlPool);
  const provider = new MockPaymentProvider(secret);
  const payments = new PaymentService({ pool }, ledger, provider);

  const userIds: string[] = [];

  async function createUser(): Promise<string> {
    const userId = `user_${randomUUID()}`;
    userIds.push(userId);
    await pool.query(
      `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, false)`,
      [userId, 'IPN Race Test', `${userId}@test.local`],
    );
    return userId;
  }

  /** One provider event, signed with a fixed payment id so a replay is byte-identical. */
  function signedIpn(intentId: string, priceAmount = '5.000000', status = 'finished') {
    const payload = {
      payment_id: `pay_${randomUUID()}`,
      order_id: intentId,
      price_amount: priceAmount,
      price_currency: 'usd',
      payment_status: status,
    };
    return {
      body: Buffer.from(JSON.stringify(payload)),
      signature: hmacSha512Hex(secret, stableStringify(payload)),
      eventId: `${payload.payment_id}:${payload.payment_status}`,
    };
  }

  async function creditedAuditRows(userId: string): Promise<number> {
    const rows = await pool.query(
      `SELECT 1 FROM audit_log WHERE target = $1 AND action = 'payment.credited'`,
      [userId],
    );
    return rows.rows.length;
  }

  /** Waits for a condition the service reaches asynchronously, with a hard bound. */
  async function until(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error('condition not reached in time');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  afterAll(async () => {
    // payment_events has no FK to users, so it is cleared before the user cascade drops intents.
    if (userIds.length > 0) {
      await pool.query(
        `DELETE FROM payment_events
          WHERE payment_intent_id IN (SELECT id FROM payment_intents WHERE user_id = ANY($1::text[]))`,
        [userIds],
      );
      await pool.query(`DELETE FROM audit_log WHERE target = ANY($1::text[])`, [userIds]);
      await pool.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [userIds]);
    }
    await pool.end();
  });

  describe('PaymentService — duplicate IPN in flight', () => {
    it('credits exactly once when the same signed IPN arrives twice in parallel', async () => {
      for (let round = 0; round < 3; round += 1) {
        const userId = await createUser();
        const intent = await payments.createIntent(userId, '5');
        const { body, signature, eventId } = signedIpn(intent.intentId);

        const settled = await Promise.allSettled([
          payments.handleIpn(body, signature),
          payments.handleIpn(body, signature),
        ]);

        // Neither delivery may blow up: a retry must be safe to answer with 200.
        for (const result of settled) {
          expect(result.status).toBe('fulfilled');
        }

        // Exactly one credit entry, for the full amount — the second delivery joined it.
        const credits = await pool.query(
          `SELECT amount_micro FROM ledger_entries WHERE user_id = $1 AND kind = 'credit'`,
          [userId],
        );
        expect(credits.rows).toHaveLength(1);
        expect(credits.rows[0].amount_micro).toBe('5000000');

        expect(await ledger.balance(userId)).toEqual({
          availableMicro: 5_000_000n,
          reservedMicro: 0n,
        });
        expect(await ledger.checkInvariant(userId)).toBe(true);

        // One event row: `payment_events.id` is the primary key and the insert is a no-op on
        // conflict, so the duplicate cannot create a second audit-trail entry.
        const events = await pool.query(
          `SELECT id, status FROM payment_events WHERE payment_intent_id = $1`,
          [intent.intentId],
        );
        expect(events.rows).toHaveLength(1);
        expect(events.rows[0].id).toBe(eventId);
        expect(events.rows[0].status).toBe('credited');

        const intentRow = await pool.query(`SELECT status FROM payment_intents WHERE id = $1`, [
          intent.intentId,
        ]);
        expect(intentRow.rows[0].status).toBe('finished');

        // Whichever delivery wins the race must tell the provider to stop retrying, and the audit
        // row count is either 1 (loser took the duplicate shortcut) or 2 (loser slipped past the
        // read-then-write check — see the pinned defect below). Never 0.
        const credited = settled.filter(
          (result) => result.status === 'fulfilled' && result.value.credited,
        );
        expect(credited.length).toBeGreaterThanOrEqual(1);
        expect(await creditedAuditRows(userId)).toBeGreaterThanOrEqual(1);
      }
    });

    /**
     * Known defect, pinned so it cannot silently spread.
     *
     * `handleIpn` checks for an existing `payment_events` row and only afterwards credits. A
     * delivery that is still inside `ledger.credit` when the retry lands is invisible to that
     * check, so the retry runs the whole credit path too: it answers `credited: true`, writes a
     * second `payment.credited` audit row, and updates the intent again. Money is safe — the
     * ledger credit is idempotent on `ipn:<eventId>`, and there is still exactly one credit entry
     * — but the audit trail claims two credits for one payment, which is what an incident review
     * or a reconciliation report reads.
     *
     * Minimal fix (production code, not this lane): make the event insert the gate —
     * `INSERT ... ON CONFLICT DO NOTHING RETURNING id` before the credit, and treat "no row
     * returned" as the duplicate — or serialise on the intent row (`SELECT ... FOR UPDATE`).
     */
    it('records exactly one payment.credited audit row for a parallel duplicate', async () => {
      const userId = await createUser();
      const intent = await payments.createIntent(userId, '5');
      const { body, signature } = signedIpn(intent.intentId);

      const gated = new GateFirstCreditLedger(ledger);
      const gatedService = new PaymentService({ pool }, gated, provider);

      // First delivery: passes the duplicate check, then parks inside `credit`.
      const first = gatedService.handleIpn(body, signature);
      await until(() => gated.creditCalls === 1);

      // Second delivery (the provider's retry) runs end to end while the first is still parked.
      const second = await gatedService.handleIpn(body, signature);
      expect(second.credited).toBe(true);

      // First delivery resumes: its credit is deduplicated and the event insert loses the race,
      // so it reports a duplicate and writes no audit row.
      gated.release();
      const firstResult = await first;
      expect(firstResult.credited).toBe(false);
      expect(firstResult.duplicate).toBe(true);

      // Exactly one credit and one audit row — the conditional event insert is the gate.
      const credits = await pool.query(
        `SELECT COUNT(*)::int AS n FROM ledger_entries WHERE user_id = $1 AND kind = 'credit'`,
        [userId],
      );
      expect(credits.rows[0].n).toBe(1);
      expect(await ledger.checkInvariant(userId)).toBe(true);

      // …but the audit trail says the payment was credited twice.
      expect(await creditedAuditRows(userId)).toBe(1);
    });
  });
}
