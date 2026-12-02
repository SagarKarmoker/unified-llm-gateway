import { randomUUID } from 'node:crypto';
import { InvalidHoldError, type LedgerPort, type SqlClient } from '@gateway/ledger';

export interface ReapResult {
  readonly released: number;
  readonly skipped: number;
}

/**
 * Releases holds abandoned by crashed clients or dropped connections. Settlement at 0 charges
 * nothing and returns the reserved amount; the audit row explains why the balance moved.
 */
export class HoldReaper {
  constructor(
    private readonly db: { pool: SqlClient },
    private readonly ledger: LedgerPort,
  ) {}

  async reap(olderThanMs = 15 * 60_000, limit = 500): Promise<ReapResult> {
    const stale = await this.db.pool.query(
      `SELECT id, user_id, amount_micro FROM holds
        WHERE status = 'open'
          AND created_at < now() - ($1::bigint * interval '1 millisecond')
        ORDER BY created_at
        LIMIT $2`,
      [olderThanMs, limit],
    );

    let released = 0;
    let skipped = 0;
    for (const row of stale.rows) {
      try {
        await this.ledger.settle(row.id, 0n);
        released += 1;
        await this.db.pool.query(
          `INSERT INTO audit_log (id, actor_id, action, target, metadata)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            `audit_${randomUUID()}`,
            null,
            'hold.reaped',
            row.id,
            JSON.stringify({ userId: row.user_id, amountMicro: String(row.amount_micro) }),
          ],
        );
      } catch (error) {
        if (error instanceof InvalidHoldError) {
          skipped += 1;
          continue;
        }
        throw error;
      }
    }
    return { released, skipped };
  }
}
