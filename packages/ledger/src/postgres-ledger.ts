import { randomUUID } from 'node:crypto';
import type { MicroUsd } from '@gateway/contracts';
import { InsufficientFundsError, InvalidAmountError, InvalidHoldError } from './errors';
import type {
  Balance,
  ChargeInput,
  ChargePort,
  ChargeResult,
  CreditInput,
  DebitInput,
  Hold,
  HoldInput,
  LedgerEntry,
  LedgerPort,
  Settlement,
} from './ledger';

/** Minimal SQL surface the adapter needs (satisfied by `pg.Pool`). */
export interface SqlClient {
  query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
  release?(): void;
}

export interface SqlPool extends SqlClient {
  connect(): Promise<SqlClient>;
}

export interface DebitRow {
  id: number;
  user_id: string;
  kind: LedgerEntry['kind'];
  amount_micro: string;
  ref: string;
  created_at: Date;
}

interface EntryRow {
  id: number;
  user_id: string;
  kind: LedgerEntry['kind'];
  amount_micro: string;
  ref: string;
  created_at: Date;
}

interface HoldRow {
  id: string;
  user_id: string;
  amount_micro: string;
  ref: string;
  status: Hold['status'];
}

const HOLD_COLUMNS = 'id, user_id, amount_micro, ref, status';

function toMicro(value: string | number | bigint): MicroUsd {
  return BigInt(value);
}

function mapEntry(row: EntryRow): LedgerEntry {
  return {
    id: String(row.id),
    userId: row.user_id,
    kind: row.kind,
    amountMicro: toMicro(row.amount_micro),
    ref: row.ref,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function mapHold(row: HoldRow): Hold {
  return {
    id: row.id,
    userId: row.user_id,
    amountMicro: toMicro(row.amount_micro),
    ref: row.ref,
    status: row.status,
  };
}

/** Shared result shape for every `charge` exit path (see `ChargeResult`). */
function chargeResult(
  requestedMicro: MicroUsd,
  chargedMicro: bigint | string,
  entry: EntryRow | null,
  replayed: boolean,
  availableMicro: MicroUsd,
): ChargeResult {
  const charged = toMicro(chargedMicro);
  return {
    status: charged >= requestedMicro ? 'charged' : 'insufficient_funds',
    requestedMicro,
    chargedMicro: charged,
    shortfallMicro: requestedMicro > charged ? requestedMicro - charged : 0n,
    availableMicro,
    entry: entry ? mapEntry(entry) : null,
    replayed,
  };
}

/**
 * Postgres implementation of the ledger contract.
 *
 * Every operation runs in a transaction. Balance mutation takes a row lock
 * (`SELECT ... FOR UPDATE`) so concurrent holds cannot overdraw, and inserts rely on
 * unique indexes for idempotency rather than read-then-write checks.
 */
export class PostgresLedger implements LedgerPort, ChargePort {
  constructor(private readonly pool: SqlPool) {}

  async credit(input: CreditInput): Promise<LedgerEntry> {
    if (input.amountMicro <= 0n) throw new InvalidAmountError('credit amount must be positive');

    return this.tx(async (client) => {
      const inserted = await client.query(
        `INSERT INTO ledger_entries (user_id, kind, amount_micro, ref)
         VALUES ($1, 'credit', $2, $3)
         ON CONFLICT (user_id, kind, ref) DO NOTHING
         RETURNING id, user_id, kind, amount_micro, ref, created_at`,
        [input.userId, input.amountMicro.toString(), input.ref],
      );

      const row = inserted.rows[0] as EntryRow | undefined;
      if (!row) {
        const existing = await client.query(
          `SELECT id, user_id, kind, amount_micro, ref, created_at
             FROM ledger_entries
            WHERE user_id = $1 AND kind = 'credit' AND ref = $2`,
          [input.userId, input.ref],
        );
        const existingRow = existing.rows[0] as EntryRow | undefined;
        if (!existingRow) throw new Error('credit conflict without an existing entry');
        return mapEntry(existingRow);
      }

      await client.query(
        `INSERT INTO ledger_accounts (user_id, available_micro)
         VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE
           SET available_micro = ledger_accounts.available_micro + EXCLUDED.available_micro,
               updated_at = now()`,
        [input.userId, input.amountMicro.toString()],
      );

      return mapEntry(row);
    });
  }

  async debit(input: DebitInput): Promise<LedgerEntry> {
    if (input.amountMicro <= 0n) throw new InvalidAmountError('debit amount must be positive');

    return this.tx(async (client) => {
      await client.query(
        `INSERT INTO ledger_accounts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
        [input.userId],
      );
      const account = await client.query(
        `SELECT available_micro FROM ledger_accounts WHERE user_id = $1 FOR UPDATE`,
        [input.userId],
      );
      const available = toMicro(account.rows[0]?.available_micro ?? '0');

      const inserted = await client.query(
        `INSERT INTO ledger_entries (user_id, kind, amount_micro, ref)
         VALUES ($1, 'debit', $2, $3)
         ON CONFLICT (user_id, kind, ref) DO NOTHING
         RETURNING id, user_id, kind, amount_micro, ref, created_at`,
        [input.userId, input.amountMicro.toString(), input.ref],
      );
      const row = inserted.rows[0] as EntryRow | undefined;
      if (!row) {
        const existing = await client.query(
          `SELECT id, user_id, kind, amount_micro, ref, created_at
             FROM ledger_entries WHERE user_id = $1 AND kind = 'debit' AND ref = $2`,
          [input.userId, input.ref],
        );
        const existingRow = existing.rows[0] as EntryRow | undefined;
        if (!existingRow) throw new Error('debit conflict without an existing entry');
        return mapEntry(existingRow);
      }

      if (available < input.amountMicro) {
        throw new InsufficientFundsError(input.userId, input.amountMicro, available);
      }
      await client.query(
        `UPDATE ledger_accounts
            SET available_micro = available_micro - $2, updated_at = now()
          WHERE user_id = $1`,
        [input.userId, input.amountMicro.toString()],
      );
      return mapEntry(row);
    });
  }

  async hold(input: HoldInput): Promise<Hold> {
    if (input.amountMicro <= 0n) throw new InvalidAmountError('hold amount must be positive');

    return this.tx(async (client) => {
      // Ensure the account row exists so the guarded UPDATE below has a row to lock.
      await client.query(
        `INSERT INTO ledger_accounts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
        [input.userId],
      );

      const holdId = `hold_${randomUUID()}`;
      const inserted = await client.query(
        `INSERT INTO holds (id, user_id, amount_micro, ref)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, ref) DO NOTHING
         RETURNING ${HOLD_COLUMNS}`,
        [holdId, input.userId, input.amountMicro.toString(), input.ref],
      );

      const row = inserted.rows[0] as HoldRow | undefined;
      if (!row) {
        const existing = await client.query(
          `SELECT ${HOLD_COLUMNS} FROM holds WHERE user_id = $1 AND ref = $2`,
          [input.userId, input.ref],
        );
        const existingRow = existing.rows[0] as HoldRow | undefined;
        if (!existingRow) throw new Error('hold conflict without an existing hold');
        return mapHold(existingRow);
      }

      // Reserve funds and record the movement in one statement. The `available >= amount`
      // predicate is the overdraft guard; zero rows updated means insufficient funds.
      const reserved = await client.query(
        `WITH acc AS (
           UPDATE ledger_accounts
              SET available_micro = available_micro - $2,
                  reserved_micro = reserved_micro + $2,
                  updated_at = now()
            WHERE user_id = $1 AND available_micro >= $2
            RETURNING 1
         ), entry AS (
           INSERT INTO ledger_entries (user_id, kind, amount_micro, ref)
           SELECT $1, 'reserve', $2, $3 FROM acc
           RETURNING 1
         )
         SELECT (SELECT count(*) FROM acc)::int AS updated`,
        [input.userId, input.amountMicro.toString(), row.id],
      );
      if (Number(reserved.rows[0]?.updated ?? 0) === 0) {
        const current = await client.query(
          `SELECT available_micro FROM ledger_accounts WHERE user_id = $1`,
          [input.userId],
        );
        throw new InsufficientFundsError(
          input.userId,
          input.amountMicro,
          toMicro(current.rows[0]?.available_micro ?? '0'),
        );
      }

      return mapHold(row);
    });
  }

  async settle(holdId: string, actualMicro: MicroUsd): Promise<Settlement> {
    if (actualMicro < 0n) throw new InvalidAmountError('settlement amount cannot be negative');

    return this.tx(async (client) => {
      // UPDATE ... RETURNING locks the hold and flips the state in one round trip.
      const found = await client.query(
        `UPDATE holds SET status = 'settled', settled_at = now()
          WHERE id = $1 AND status = 'open'
          RETURNING ${HOLD_COLUMNS}`,
        [holdId],
      );
      let row = found.rows[0] as HoldRow | undefined;
      if (!row) {
        const existing = await client.query(
          `SELECT status FROM holds WHERE id = $1`,
          [holdId],
        );
        if (existing.rows.length === 0) throw new InvalidHoldError(holdId, 'not found');
        throw new InvalidHoldError(holdId, 'already settled');
      }

      const reserved = toMicro(row.amount_micro);
      if (actualMicro > reserved) {
        throw new InvalidHoldError(
          holdId,
          `settlement ${actualMicro} exceeds reserved ${reserved}`,
        );
      }

      const released = reserved - actualMicro;

      // Release the reservation and record the movement(s) in one statement. Values are cast
      // explicitly: an untyped parameter inside VALUES is inferred as text and breaks the
      // numeric column. Rows with a zero amount are filtered out by the predicate.
      await client.query(
        `WITH acc AS (
           UPDATE ledger_accounts
              SET reserved_micro = reserved_micro - $2::numeric,
                  available_micro = available_micro + $3::numeric,
                  updated_at = now()
            WHERE user_id = $1
            RETURNING 1
         ), entry AS (
           INSERT INTO ledger_entries (user_id, kind, amount_micro, ref)
           SELECT v.user_id, v.kind, v.amount_micro, v.ref
             FROM (VALUES
                     ($1::text, 'debit'::text,   $4::numeric, $5::text),
                     ($1::text, 'release'::text, $3::numeric, $5::text)
                  ) AS v(user_id, kind, amount_micro, ref)
            WHERE v.amount_micro > 0
           RETURNING 1
         )
         SELECT (SELECT count(*) FROM acc)::int AS updated`,
        [
          row.user_id,
          reserved.toString(),
          released.toString(),
          actualMicro.toString(),
          holdId,
        ],
      );
      return {
        hold: { ...mapHold(row), status: 'settled' },
        chargedMicro: actualMicro,
        releasedMicro: released,
      };
    });
  }

  /**
   * Charges the overage part of a settlement (TD-7).
   *
   * Idempotency comes from `ledger_entries_user_kind_ref_key`: a replayed `ref` reads the entry
   * that already exists and reports it as `replayed`, so a retried gateway request never debits
   * twice. The account row is locked before the balance is read, so two concurrent charges for
   * one hold serialize and the second sees the first one's debit. `available_micro >= 0` is
   * enforced by the database check constraint as the last line of defence; the `WHERE` guard on
   * the update keeps a rejected charge from ever reaching it.
   *
   * A low balance is not an error: the caller must be able to finish the request, record the
   * full cost and flag the shortfall. Hence the typed result instead of `InsufficientFundsError`.
   */
  async charge(input: ChargeInput): Promise<ChargeResult> {
    if (input.amountMicro <= 0n) throw new InvalidAmountError('charge amount must be positive');

    return this.tx(async (client) => {
      await client.query(
        `INSERT INTO ledger_accounts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
        [input.userId],
      );
      const account = await client.query(
        `SELECT available_micro FROM ledger_accounts WHERE user_id = $1 FOR UPDATE`,
        [input.userId],
      );
      const available = toMicro(account.rows[0]?.available_micro ?? '0');

      // Replay probe under the account lock: a second call with the same ref waits here and
      // then reads the entry the first one committed.
      const replayed = await client.query(
        `SELECT id, user_id, kind, amount_micro, ref, created_at
           FROM ledger_entries WHERE user_id = $1 AND kind = 'debit' AND ref = $2`,
        [input.userId, input.ref],
      );
      const replayedRow = replayed.rows[0] as EntryRow | undefined;
      if (replayedRow) {
        return chargeResult(input.amountMicro, replayedRow.amount_micro, replayedRow, true, available);
      }

      if (available < input.amountMicro && !input.allowPartial) {
        return chargeResult(input.amountMicro, 0n, null, false, available);
      }
      const chargeable = available < input.amountMicro ? available : input.amountMicro;
      if (chargeable <= 0n) return chargeResult(input.amountMicro, 0n, null, false, available);

      const inserted = await client.query(
        `INSERT INTO ledger_entries (user_id, kind, amount_micro, ref)
         VALUES ($1, 'debit', $2, $3)
         ON CONFLICT (user_id, kind, ref) DO NOTHING
         RETURNING id, user_id, kind, amount_micro, ref, created_at`,
        [input.userId, chargeable.toString(), input.ref],
      );
      const insertedRow = inserted.rows[0] as EntryRow | undefined;
      if (!insertedRow) {
        // Defensive: another writer won the insert despite the lock. Treat it as the replay it is.
        const existing = await client.query(
          `SELECT id, user_id, kind, amount_micro, ref, created_at
             FROM ledger_entries WHERE user_id = $1 AND kind = 'debit' AND ref = $2`,
          [input.userId, input.ref],
        );
        const existingRow = existing.rows[0] as EntryRow | undefined;
        if (!existingRow) throw new Error('charge conflict without an existing entry');
        return chargeResult(input.amountMicro, existingRow.amount_micro, existingRow, true, available);
      }

      const debited = await client.query(
        `UPDATE ledger_accounts
            SET available_micro = available_micro - $2, updated_at = now()
          WHERE user_id = $1 AND available_micro >= $2`,
        [input.userId, chargeable.toString()],
      );
      if ((debited.rowCount ?? 0) === 0) {
        throw new InsufficientFundsError(input.userId, chargeable, available);
      }

      return chargeResult(
        input.amountMicro,
        chargeable,
        insertedRow,
        false,
        available - chargeable,
      );
    });
  }

  async balance(userId: string): Promise<Balance> {
    const result = await this.pool.query(
      `SELECT available_micro, reserved_micro FROM ledger_accounts WHERE user_id = $1`,
      [userId],
    );
    const row = result.rows[0] as { available_micro: string; reserved_micro: string } | undefined;
    return {
      availableMicro: toMicro(row?.available_micro ?? '0'),
      reservedMicro: toMicro(row?.reserved_micro ?? '0'),
    };
  }

  async entries(userId: string): Promise<readonly LedgerEntry[]> {
    const result = await this.pool.query(
      `SELECT id, user_id, kind, amount_micro, ref, created_at
         FROM ledger_entries WHERE user_id = $1 ORDER BY id`,
      [userId],
    );
    return (result.rows as EntryRow[]).map(mapEntry);
  }

  /** Audit helper: credits − debits must equal available + reserved. */
  async checkInvariant(userId: string): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT
         COALESCE(SUM(CASE WHEN kind = 'credit' THEN amount_micro ELSE 0 END), 0)
       - COALESCE(SUM(CASE WHEN kind = 'debit'  THEN amount_micro ELSE 0 END), 0) AS net
         FROM ledger_entries WHERE user_id = $1`,
      [userId],
    );
    const net = toMicro(result.rows[0]?.net ?? '0');
    const { availableMicro, reservedMicro } = await this.balance(userId);
    return net === availableMicro + reservedMicro;
  }

  private async tx<T>(fn: (client: SqlClient) => Promise<T>): Promise<T> {
    // Concurrent holds/settles can deadlock (40P01) or fail to serialize (40001). Both abort
    // the whole transaction, so a bounded retry is safe and removes spurious 500s.
    const attempts = 3;
    for (let attempt = 1; ; attempt += 1) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        const code = (error as { code?: string }).code;
        const retryable = code === '40P01' || code === '40001';
        if (retryable && attempt < attempts) {
          client.release?.();
          await new Promise((resolve) => setTimeout(resolve, 5 * attempt + Math.random() * 5));
          continue;
        }
        throw error;
      } finally {
        // A retried attempt has already released; release is idempotent in `pg`.
        client.release?.();
      }
    }
  }
}
