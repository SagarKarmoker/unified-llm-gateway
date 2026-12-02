import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { IntentSweeper } from './intent-sweeper';

loadDotenv({ path: ['.env', '../../.env'] });

const url = process.env.DATABASE_URL;

if (!url) {
  describe.skip('IntentSweeper (DATABASE_URL not set)', () => {
    it('skipped', () => {});
  });
} else {
  const pool = new Pool({ connectionString: url, max: 5 });
  const sweeper = new IntentSweeper({ pool });
  const createdIntents: string[] = [];
  const createdUsers: string[] = [];

  async function createIntent(input: {
    status: 'pending' | 'finished';
    ageMinutes: number;
  }): Promise<string> {
    const userId = `user_${randomUUID()}`;
    createdUsers.push(userId);
    await pool.query(
      `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, 'Sweep', $2, false)`,
      [userId, `${userId}@test.local`],
    );
    const intentId = `intent_${randomUUID()}`;
    createdIntents.push(intentId);
    await pool.query(
      `INSERT INTO payment_intents (id, user_id, amount_micro, status, created_at)
       VALUES ($1, $2, 1000000, $3, now() - ($4::int * interval '1 minute'))`,
      [intentId, userId, input.status, input.ageMinutes],
    );
    return intentId;
  }

  afterAll(async () => {
    if (createdUsers.length) {
      await pool.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [createdUsers]);
    }
    await pool.end();
  });

  describe('IntentSweeper', () => {
    it('expires stale pending intents and leaves fresh or finished ones alone', async () => {
      const stale = await createIntent({ status: 'pending', ageMinutes: 120 });
      const fresh = await createIntent({ status: 'pending', ageMinutes: 5 });
      const finished = await createIntent({ status: 'finished', ageMinutes: 120 });

      const result = await sweeper.expire(60 * 60_000);
      expect(result.ids).toContain(stale);
      expect(result.ids).not.toContain(fresh);
      expect(result.ids).not.toContain(finished);

      const rows = await pool.query(`SELECT id, status FROM payment_intents WHERE id = ANY($1::text[])`, [
        createdIntents,
      ]);
      const status = Object.fromEntries(rows.rows.map((row) => [row.id, row.status]));
      expect(status[stale]).toBe('expired');
      expect(status[fresh]).toBe('pending');
      expect(status[finished]).toBe('finished');
    });

    it('writes one audit row per sweep that changed something', async () => {
      const before = await pool.query(
        `SELECT COUNT(*)::int AS count FROM audit_log WHERE action = 'payment_intents.expired'`,
      );
      const stale = await createIntent({ status: 'pending', ageMinutes: 120 });
      await sweeper.expire(60 * 60_000);
      const after = await pool.query(
        `SELECT COUNT(*)::int AS count FROM audit_log WHERE action = 'payment_intents.expired'`,
      );
      expect(after.rows[0].count).toBeGreaterThan(before.rows[0].count);

      const audit = await pool.query(
        `SELECT metadata FROM audit_log WHERE action = 'payment_intents.expired' ORDER BY created_at DESC LIMIT 1`,
      );
      expect(audit.rows[0].metadata.ids).toContain(stale);
    });
  });
}
