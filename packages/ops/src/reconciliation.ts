import { randomUUID } from 'node:crypto';
import type { SqlClient } from '@gateway/ledger';

export interface ReconciliationReport {
  readonly checkedAt: string;
  readonly matched: boolean;
  readonly stalePendingIntents: { count: number; ids: string[] };
  readonly creditedEventsWithoutLedgerEntry: string[];
  readonly orphanTopupCredits: string[];
  readonly eventsNeedingReview: number;
  readonly staleOpenHolds: number;
}

/**
 * Internal consistency check across the money path.
 *
 * Every credited IPN must have exactly one matching ledger credit (`ipn:<eventId>`), and every
 * ledger top-up credit must trace back to a stored event. Anything else is a defect, not noise.
 *
 * Provider-side reconciliation (NowPayments payouts vs. our events) needs sandbox/live
 * credentials (D11) and is the second half of lane S3-2.
 */
export class ReconciliationService {
  constructor(private readonly db: { pool: SqlClient }) {}

  async run(olderThanMs = 60 * 60_000): Promise<ReconciliationReport> {
    const stale = await this.db.pool.query(
      `SELECT id FROM payment_intents
        WHERE status = 'pending'
          AND created_at < now() - ($1::bigint * interval '1 millisecond')
        ORDER BY created_at LIMIT 100`,
      [olderThanMs],
    );

    const creditedWithoutLedger = await this.db.pool.query(
      `SELECT e.id
         FROM payment_events e
         LEFT JOIN ledger_entries l
           ON l.kind = 'credit' AND l.ref = 'ipn:' || e.id
        WHERE e.status = 'credited' AND l.id IS NULL
        LIMIT 100`,
    );

    const orphanCredits = await this.db.pool.query(
      `SELECT l.ref
         FROM ledger_entries l
         LEFT JOIN payment_events e ON e.id = replace(l.ref, 'ipn:', '')
        WHERE l.kind = 'credit' AND l.ref LIKE 'ipn:%' AND e.id IS NULL
        LIMIT 100`,
    );

    const review = await this.db.pool.query(
      `SELECT COUNT(*)::int AS count FROM payment_events WHERE status = 'review'`,
    );

    const staleHolds = await this.db.pool.query(
      `SELECT COUNT(*)::int AS count FROM holds
        WHERE status = 'open' AND created_at < now() - ($1::bigint * interval '1 millisecond')`,
      [olderThanMs],
    );

    const report: ReconciliationReport = {
      checkedAt: new Date().toISOString(),
      matched:
        stale.rows.length === 0 &&
        creditedWithoutLedger.rows.length === 0 &&
        orphanCredits.rows.length === 0 &&
        Number(staleHolds.rows[0].count) === 0,
      stalePendingIntents: { count: stale.rows.length, ids: stale.rows.map((row: any) => row.id) },
      creditedEventsWithoutLedgerEntry: creditedWithoutLedger.rows.map((row: any) => row.id),
      orphanTopupCredits: orphanCredits.rows.map((row: any) => String(row.ref)),
      eventsNeedingReview: Number(review.rows[0].count),
      staleOpenHolds: Number(staleHolds.rows[0].count),
    };

    await this.db.pool.query(
      `INSERT INTO audit_log (id, actor_id, action, target, metadata)
       VALUES ($1, $2, $3, $4, $5)`,
      [`audit_${randomUUID()}`, null, 'reconciliation.run', null, JSON.stringify(report)],
    );

    return report;
  }
}
