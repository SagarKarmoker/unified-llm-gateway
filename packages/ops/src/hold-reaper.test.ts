import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { PostgresLedger, type SqlPool } from '@gateway/ledger';
import { HoldReaper } from './hold-reaper';

loadDotenv({ path: ['.env', '../../.env'] });

const url = process.env.DATABASE_URL;

if (!url) {
  describe.skip('HoldReaper (DATABASE_URL not set)', () => {
    it('skipped', () => {});
  });
} else {
  const pool = new Pool({ connectionString: url, max: 5 });
  const ledger = new PostgresLedger(pool as unknown as SqlPool);
  const reaper = new HoldReaper({ pool }, ledger);

  const createdUsers: string[] = [];

  afterAll(async () => {
    if (createdUsers.length) {
      await pool.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [createdUsers]);
    }
    await pool.end();
  });

  describe('HoldReaper', () => {
    it('releases a stale hold, restores the balance and audits it', async () => {
      const userId = `user_${randomUUID()}`;
      createdUsers.push(userId);
      await pool.query(
        `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, false)`,
        [userId, 'Reaper Test', `${userId}@test.local`],
      );
      await ledger.credit({ userId, amountMicro: 1_000n, source: 'topup', ref: 'topup' });
      const hold = await ledger.hold({ userId, amountMicro: 400n, ref: 'abandoned' });

      await pool.query(
        `UPDATE holds SET created_at = now() - interval '100 years' WHERE id = $1`,
        [hold.id],
      );

      // Reap with a threshold far above other suites' fixtures so parallel files cannot interfere.
      const result = await reaper.reap(20 * 24 * 60 * 60_000);
      expect(result.released).toBeGreaterThanOrEqual(1);

      expect(await ledger.balance(userId)).toEqual({ availableMicro: 1_000n, reservedMicro: 0n });
      const holdRow = await pool.query(`SELECT status FROM holds WHERE id = $1`, [hold.id]);
      expect(holdRow.rows[0].status).toBe('settled');

      const audit = await pool.query(`SELECT action FROM audit_log WHERE target = $1`, [hold.id]);
      expect(audit.rows[0].action).toBe('hold.reaped');
    });

    it('leaves fresh holds alone', async () => {
      const userId = `user_${randomUUID()}`;
      createdUsers.push(userId);
      await pool.query(
        `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, false)`,
        [userId, 'Reaper Test', `${userId}@test.local`],
      );
      await ledger.credit({ userId, amountMicro: 1_000n, source: 'topup', ref: 'topup' });
      const hold = await ledger.hold({ userId, amountMicro: 100n, ref: 'fresh' });

      await reaper.reap(20 * 24 * 60 * 60_000);
      const row = await pool.query(`SELECT status FROM holds WHERE id = $1`, [hold.id]);
      expect(row.rows[0].status).toBe('open');
      expect((await ledger.balance(userId)).reservedMicro).toBe(100n);
    });
  });
}
