import { randomUUID } from 'node:crypto';
import type { SqlClient } from '@gateway/ledger';

export interface ExpireResult {
  readonly expired: number;
  readonly ids: string[];
}

/**
 * Closes invoices the provider will never settle. Expired intents keep their rows (audit trail)
 * and are ignored by the stale-intent reconciliation check from then on.
 *
 * A late IPN is still honoured: `PaymentService.handleIpn` credits on a valid signature regardless
 * of the stored status, so expiring is bookkeeping, never a way to refuse money.
 */
export class IntentSweeper {
  constructor(private readonly db: { pool: SqlClient }) {}

  async expire(olderThanMs = 60 * 60_000, limit = 500): Promise<ExpireResult> {
    const result = await this.db.pool.query(
      `UPDATE payment_intents
          SET status = 'expired', updated_at = now()
        WHERE id IN (
          SELECT id FROM payment_intents
           WHERE status = 'pending'
             AND created_at < now() - ($1::bigint * interval '1 millisecond')
           ORDER BY created_at
           LIMIT $2
        )
        RETURNING id`,
      [olderThanMs, limit],
    );

    const ids = result.rows.map((row: { id: string }) => row.id);
    if (ids.length > 0) {
      await this.db.pool.query(
        `INSERT INTO audit_log (id, actor_id, action, target, metadata)
         VALUES ($1, $2, 'payment_intents.expired', NULL, $3)`,
        [`audit_${randomUUID()}`, null, JSON.stringify({ count: ids.length, ids })],
      );
    }

    return { expired: ids.length, ids };
  }
}
