import { randomUUID } from 'node:crypto';
import type { MicroUsd } from '@gateway/contracts';
import { InsufficientFundsError, InvalidAmountError, InvalidHoldError } from './errors';
import type {
  Balance,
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

function toMicro(value: string | number): MicroUsd {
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

/**
 * Postgres implementation of the ledger contract.
 *
 * Every operation runs in a transaction. Balance mutation takes a row lock
 * (`SELECT ... FOR UPDATE`) so concurrent holds cannot overdraw, and inserts rely on
 * unique indexes for idempotency rather than read-then-write checks.
 */
export class PostgresLedger implements LedgerPort {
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
      // One statement both ensures the row exists and locks it for the balance check.
      // The no-op UPDATE exists only to take the row lock and return the current balance.
      const account = await client.query(
        `INSERT INTO ledger_accounts (user_id)
         VALUES ($1)
         ON CONFLICT (user_id) DO UPDATE SET updated_at = ledger_accounts.updated_at
         RETURNING available_micro`,
        [input.userId],
      );
      const available = toMicro(account.rows[0]?.available_micro ?? '0');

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

      if (available < input.amountMicro) {
        throw new InsufficientFundsError(input.userId, input.amountMicro, available);
      }

      await client.query(
        `UPDATE ledger_accounts
            SET available_micro = available_micro - $2,
                reserved_micro = reserved_micro + $2,
                updated_at = now()
          WHERE user_id = $1`,
        [input.userId, input.amountMicro.toString()],
      );
      await client.query(
        `INSERT INTO ledger_entries (user_id, kind, amount_micro, ref)
         VALUES ($1, 'reserve', $2, $3)`,
        [input.userId, input.amountMicro.toString(), row.id],
      );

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
      await client.query(
        `UPDATE ledger_accounts
            SET reserved_micro = reserved_micro - $2,
                available_micro = available_micro + $3,
                updated_at = now()
          WHERE user_id = $1`,
        [row.user_id, reserved.toString(), released.toString()],
      );

      // Both movements land in one statement (debit and/or release).
      const values: string[] = [];
      const params: string[] = [row.user_id, holdId];
      if (actualMicro > 0n) {
        values.push(`($1, 'debit', $3, $2)`);
        params.push(actualMicro.toString());
      }
      if (released > 0n) {
        values.push(`($1, 'release', $${params.length + 1}, $2)`);
        params.push(released.toString());
      }
      if (values.length > 0) {
        await client.query(
          `INSERT INTO ledger_entries (user_id, kind, amount_micro, ref) VALUES ${values.join(', ')}`,
          params,
        );
      }

      return {
        hold: { ...mapHold(row), status: 'settled' },
        chargedMicro: actualMicro,
        releasedMicro: released,
      };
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
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release?.();
    }
  }
}
