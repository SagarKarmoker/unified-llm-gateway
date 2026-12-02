import { randomUUID } from 'node:crypto';
import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import {
  InvalidHoldError,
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
import { HoldReaper } from './hold-reaper';

/**
 * Race drill: a client settles its hold at the same moment `HoldReaper` reaps it as abandoned.
 *
 * Both paths funnel into `ledger.settle`, which flips `holds.status` from `open` to `settled` with
 * one conditional `UPDATE`. Whoever wins releases the reservation exactly once; the loser gets
 * `InvalidHoldError` (client) or counts a skip (reaper). The account row is mutated by the same
 * transaction, so `reserved_micro` can never be decremented twice and never goes negative.
 */
loadDotenv({ path: ['.env', '../../.env'] });

const url = process.env.DATABASE_URL;

/**
 * The reaper's `reap()` scans every user's stale holds — there is no scope argument. To keep this
 * suite from settling another suite's fixture (e.g. the reconciliation test's 2-hour-old hold), its
 * own hold is backdated a century and the threshold is 20 days, far outside anything a test or a
 * live request leaves behind: abandoned holds are minutes old, not weeks.
 *
 * 20 days and not more: `reap()` binds the threshold as `$1::int`, so anything above
 * 2_147_483_647 ms (~24.8 days) makes Postgres reject the query with
 * `value out of range for type integer`. `WORKER_HOLD_TTL_MS` is capped at 24 h, so production
 * cannot reach it — but the admin `POST /admin/holds/reap` path takes unvalidated minutes and can.
 */
const HOLD_AGE_SQL = `now() - interval '100 years'`;
const REAP_OLDER_THAN_MS = 20 * 24 * 60 * 60 * 1_000;

/** Parks the client's settle so the reaper can win the same race deterministically. */
class ParkedSettleLedger implements LedgerPort {
  settleEntered = false;
  private releaseGate!: () => void;
  private readonly gate = new Promise<void>((resolve) => {
    this.releaseGate = resolve;
  });

  constructor(private readonly inner: LedgerPort) {}

  async settle(holdId: string, actualMicro: bigint): Promise<Settlement> {
    this.settleEntered = true;
    await this.gate;
    return this.inner.settle(holdId, actualMicro);
  }

  release(): void {
    this.releaseGate();
  }

  credit(input: CreditInput): Promise<LedgerEntry> {
    return this.inner.credit(input);
  }

  debit(input: DebitInput): Promise<LedgerEntry> {
    return this.inner.debit(input);
  }

  hold(input: HoldInput): Promise<Hold> {
    return this.inner.hold(input);
  }

  balance(userId: string): Promise<Balance> {
    return this.inner.balance(userId);
  }

  entries(userId: string): Promise<readonly LedgerEntry[]> {
    return this.inner.entries(userId);
  }
}

if (!url) {
  describe.skip('HoldReaper race (DATABASE_URL not set)', () => {
    it('skipped', () => {});
  });
} else {
  const pool = new Pool({ connectionString: url, max: 5 });
  const ledger = new PostgresLedger(pool as unknown as SqlPool);
  const reaper = new HoldReaper({ pool }, ledger);

  const userIds: string[] = [];
  const holdIds: string[] = [];

  async function createUserWithHold(): Promise<{ userId: string; holdId: string }> {
    const userId = `user_${randomUUID()}`;
    userIds.push(userId);
    await pool.query(
      `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, false)`,
      [userId, 'Reaper Race Test', `${userId}@test.local`],
    );
    await ledger.credit({ userId, amountMicro: 1_000n, source: 'topup', ref: 'topup' });
    const hold = await ledger.hold({ userId, amountMicro: 400n, ref: 'race' });
    holdIds.push(hold.id);
    // Make it look abandoned so the reaper selects it in the same tick as the client settles.
    await pool.query(`UPDATE holds SET created_at = ${HOLD_AGE_SQL} WHERE id = $1`, [hold.id]);
    return { userId, holdId: hold.id };
  }

  /** Never rejects: the caller asserts on `ok` instead of wrapping every step in try/catch. */
  async function attempt<T>(
    run: () => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
    try {
      return { ok: true, value: await run() };
    } catch (error) {
      return { ok: false, error };
    }
  }

  async function until(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error('condition not reached in time');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  async function entriesFor(userId: string, holdId: string) {
    const result = await pool.query(
      `SELECT kind, amount_micro FROM ledger_entries
        WHERE user_id = $1 AND ref = $2 ORDER BY id`,
      [userId, holdId],
    );
    const rows = result.rows as { kind: string; amount_micro: string }[];
    return {
      rows,
      of: (kind: string) => rows.filter((row) => row.kind === kind),
    };
  }

  async function reapedAuditRows(holdId: string): Promise<number> {
    const result = await pool.query(
      `SELECT 1 FROM audit_log WHERE target = $1 AND action = 'hold.reaped'`,
      [holdId],
    );
    return result.rows.length;
  }

  afterAll(async () => {
    // audit_log has no FK to users/holds, so it goes first; holds and entries go with the cascade.
    if (holdIds.length > 0) {
      await pool.query(`DELETE FROM audit_log WHERE target = ANY($1::text[])`, [holdIds]);
    }
    if (userIds.length > 0) {
      await pool.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::text[])`, [userIds]);
      await pool.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [userIds]);
    }
    await pool.end();
  });

  describe('HoldReaper vs. an in-flight settle', () => {
    it('lets exactly one side win and releases the reservation once', async () => {
      for (let round = 0; round < 4; round += 1) {
        const { userId, holdId } = await createUserWithHold();

        const [client, reap] = await Promise.all([
          attempt(() => ledger.settle(holdId, 250n)),
          attempt(() => reaper.reap(REAP_OLDER_THAN_MS)),
        ]);

        // A failure in the reaper is a test bug, not a race outcome.
        expect(reap.ok).toBe(true);

        // The hold is settled exactly once, whichever side got there first.
        const hold = await pool.query(`SELECT status FROM holds WHERE id = $1`, [holdId]);
        expect(hold.rows[0].status).toBe('settled');

        const entries = await entriesFor(userId, holdId);
        const released = entries.of('release');
        expect(entries.of('reserve')).toHaveLength(1);
        expect(released).toHaveLength(1);
        expect(entries.of('debit').length).toBeLessThanOrEqual(1);

        const balance = await ledger.balance(userId);
        expect(balance.reservedMicro).toBe(0n);
        expect(balance.reservedMicro >= 0n).toBe(true);
        const reaped = await reapedAuditRows(holdId);

        if (client.ok) {
          // Client settled first: charged 250, released 150, reaper found nothing left to do
          // (it either counted a skip or did not select the hold).
          expect(client.value.chargedMicro).toBe(250n);
          expect(client.value.releasedMicro).toBe(150n);
          expect(released[0]!.amount_micro).toBe('150');
          expect(entries.of('debit')).toHaveLength(1);
          expect(entries.of('debit')[0]!.amount_micro).toBe('250');
          expect(balance.availableMicro).toBe(750n);
          expect(reaped).toBe(0);
        } else {
          // Reaper settled first at 0: the whole 400 comes back and the client is rejected.
          expect(client.error).toBeInstanceOf(InvalidHoldError);
          expect(released[0]!.amount_micro).toBe('400');
          expect(entries.of('debit')).toHaveLength(0);
          expect(balance.availableMicro).toBe(1_000n);
          expect(reaped).toBe(1);
        }

        // Whichever way it went: credits − debits === available + reserved.
        expect(await ledger.checkInvariant(userId)).toBe(true);
      }
    }, 30_000);

    it('rejects the losing client settle once the reaper has won', async () => {
      const { userId, holdId } = await createUserWithHold();
      const parked = new ParkedSettleLedger(ledger);

      // Client settle is in flight (and parked), so the two paths really do overlap…
      const clientRun = attempt(() => parked.settle(holdId, 250n));
      await until(() => parked.settleEntered);

      // …then the reaper wins and releases the whole reservation.
      const reap = await reaper.reap(REAP_OLDER_THAN_MS);
      expect(reap.released).toBeGreaterThanOrEqual(1);
      parked.release();

      const client = await clientRun;
      if (client.ok) throw new Error('the client settle should have lost to the reaper');
      expect(client.error).toBeInstanceOf(InvalidHoldError);

      // A late client settle must not release anything a second time.
      const entries = await entriesFor(userId, holdId);
      expect(entries.of('release')).toHaveLength(1);
      expect(entries.of('release')[0]!.amount_micro).toBe('400');
      expect(entries.of('debit')).toHaveLength(0);
      expect(await ledger.balance(userId)).toEqual({
        availableMicro: 1_000n,
        reservedMicro: 0n,
      });
      expect(await reapedAuditRows(holdId)).toBe(1);
      expect(await ledger.checkInvariant(userId)).toBe(true);
    }, 30_000);

    it('keeps reserved_micro non-negative when settles and the reaper all contend', async () => {
      const { userId, holdId } = await createUserWithHold();

      // Three contenders on one hold: two settles with different amounts plus the reaper.
      await Promise.all([
        attempt(() => ledger.settle(holdId, 100n)),
        attempt(() => ledger.settle(holdId, 300n)),
        attempt(() => reaper.reap(REAP_OLDER_THAN_MS)),
      ]);

      const balance = await ledger.balance(userId);
      expect(balance.reservedMicro >= 0n).toBe(true);
      expect(balance.reservedMicro).toBe(0n);
      // At most one of the three moved money, and none of them could have overdrawn.
      expect(balance.availableMicro >= 0n).toBe(true);
      expect([700n, 900n, 1_000n]).toContain(balance.availableMicro);
      expect(await ledger.checkInvariant(userId)).toBe(true);

      const entries = await entriesFor(userId, holdId);
      expect(entries.of('release')).toHaveLength(1);
      expect(entries.of('debit').length).toBeLessThanOrEqual(1);
    }, 30_000);
  });
}
