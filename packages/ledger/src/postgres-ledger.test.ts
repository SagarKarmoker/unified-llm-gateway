import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { chargeContract, ledgerContract } from './contract';
import { PostgresLedger, type SqlPool } from './postgres-ledger';

loadDotenv({ path: ['.env', '../../.env'] });

const url = process.env.DATABASE_URL;

if (!url) {
  describe.skip('PostgresLedger (DATABASE_URL not set)', () => {
    it('skipped', () => {});
  });
} else {
  const pool = new Pool({ connectionString: url, max: 20 });
  const ledger = new PostgresLedger(pool as unknown as SqlPool);

  afterAll(async () => {
    await pool.end();
  });

  const prepareUser = async (userId: string): Promise<void> => {
    await pool.query(
      `INSERT INTO "user" (id, name, email, email_verified)
       VALUES ($1, $2, $3, false) ON CONFLICT (id) DO NOTHING`,
      [userId, 'Test User', `${userId}@test.local`],
    );
  };

  ledgerContract(
    'PostgresLedger',
    async () => ledger,
    { credit: 1_000_000n, hold: 400_000n, charge: 150_000n },
    { prepareUser },
  );

  chargeContract('PostgresLedger', async () => ledger, { prepareUser });

  describe('PostgresLedger specifics', () => {
    it('handles 20 concurrent holds without overdrawing', async () => {
      const user = `user_${randomUUID()}`;
      await prepareUser(user);
      await ledger.credit({ userId: user, amountMicro: 1_000n, source: 'topup', ref: 'topup_c' });

      const results = await Promise.allSettled(
        Array.from({ length: 20 }, (_, index) =>
          ledger.hold({ userId: user, amountMicro: 100n, ref: `concurrent_${index}` }),
        ),
      );

      const granted = results.filter((result) => result.status === 'fulfilled').length;
      expect(granted).toBe(10);
      expect(await ledger.balance(user)).toEqual({ availableMicro: 0n, reservedMicro: 1_000n });
      expect(await ledger.checkInvariant(user)).toBe(true);
    });

    it('preserves precision for large amounts', async () => {
      const user = `user_${randomUUID()}`;
      await prepareUser(user);
      const big = 9_000_000_000_000_000n; // 9e15 micro-USD = 9e9 USD
      await ledger.credit({ userId: user, amountMicro: big, source: 'topup', ref: 'big' });
      const hold = await ledger.hold({ userId: user, amountMicro: big - 1n, ref: 'big_hold' });
      await ledger.settle(hold.id, 1n);
      expect(await ledger.balance(user)).toEqual({ availableMicro: big - 1n, reservedMicro: 0n });
    });

    it('enforces non-negative balances at the database level', async () => {
      const user = `user_${randomUUID()}`;
      await prepareUser(user);
      await ledger.credit({ userId: user, amountMicro: 10n, source: 'topup', ref: 'c' });
      await expect(
        pool.query(`UPDATE ledger_accounts SET available_micro = -1 WHERE user_id = $1`, [user]),
      ).rejects.toThrow(/ledger_accounts_available_non_negative/);
    });
  });
}
