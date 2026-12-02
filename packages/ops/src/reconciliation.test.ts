import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { ReconciliationService } from './reconciliation';

loadDotenv({ path: ['.env', '../../.env'] });

const url = process.env.DATABASE_URL;

if (!url) {
  describe.skip('ReconciliationService (DATABASE_URL not set)', () => {
    it('skipped', () => {});
  });
} else {
  const pool = new Pool({ connectionString: url, max: 5 });
  const reconciliation = new ReconciliationService({ pool });

  const created = { users: [] as string[], events: [] as string[] };

  async function createUser(): Promise<string> {
    const userId = `user_${randomUUID()}`;
    created.users.push(userId);
    await pool.query(
      `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, false)`,
      [userId, 'Recon Test', `${userId}@test.local`],
    );
    return userId;
  }

  afterAll(async () => {
    // Remove the anomalies this suite deliberately creates so the dev DB stays reconcilable.
    if (created.events.length) {
      await pool.query(`DELETE FROM payment_events WHERE id = ANY($1::text[])`, [created.events]);
    }
    if (created.users.length) {
      await pool.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [created.users]);
    }
    await pool.end();
  });

  describe('ReconciliationService', () => {
    it('detects a credited event with no ledger entry', async () => {
      const userId = await createUser();
      const intentId = `intent_${randomUUID()}`;
      const eventId = `evt_${randomUUID()}`;
      created.events.push(eventId);
      await pool.query(
        `INSERT INTO payment_intents (id, user_id, amount_micro, status) VALUES ($1, $2, 1000000, 'finished')`,
        [intentId, userId],
      );
      await pool.query(
        `INSERT INTO payment_events (id, payment_intent_id, status, raw_payload)
         VALUES ($1, $2, 'credited', '{}'::jsonb)`,
        [eventId, intentId],
      );

      const report = await reconciliation.run();
      expect(report.matched).toBe(false);
      expect(report.creditedEventsWithoutLedgerEntry).toContain(eventId);
    });

    it('detects an orphan top-up credit', async () => {
      const userId = await createUser();
      const ref = `ipn:missing_${randomUUID()}`;
      await pool.query(
        `INSERT INTO ledger_entries (user_id, kind, amount_micro, ref) VALUES ($1, 'credit', 1000, $2)`,
        [userId, ref],
      );

      const report = await reconciliation.run();
      expect(report.matched).toBe(false);
      expect(report.orphanTopupCredits).toContain(ref);
    });

    it('flags stale pending intents and stale holds', async () => {
      const userId = await createUser();
      const intentId = `intent_${randomUUID()}`;
      await pool.query(
        `INSERT INTO payment_intents (id, user_id, amount_micro, status, created_at)
         VALUES ($1, $2, 1000000, 'pending', now() - interval '2 hours')`,
        [intentId, userId],
      );
      const holdId = `hold_${randomUUID()}`;
      await pool.query(
        `INSERT INTO holds (id, user_id, amount_micro, ref, status, created_at)
         VALUES ($1, $2, 100, $3, 'open', now() - interval '2 hours')`,
        [holdId, userId, `req_${randomUUID()}`],
      );

      const report = await reconciliation.run(60 * 60_000);
      expect(report.matched).toBe(false);
      expect(report.stalePendingIntents.ids).toContain(intentId);
      expect(report.staleOpenHolds).toBeGreaterThanOrEqual(1);
    });

    it('writes an audit row per run', async () => {
      await reconciliation.run();
      const audit = await pool.query(
        `SELECT COUNT(*)::int AS count FROM audit_log WHERE action = 'reconciliation.run'`,
      );
      expect(audit.rows[0].count).toBeGreaterThan(0);
    });
  });
}
