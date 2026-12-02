import { randomUUID } from 'node:crypto';
import { CREDITABLE_STATUSES, type PaymentProviderPort } from '@gateway/payments';
import type { SqlClient } from '@gateway/ledger';

export interface ProviderMismatch {
  readonly eventId: string;
  readonly providerStatus: string;
  readonly storedStatus: string;
  readonly providerPaidMicro: string;
  readonly ledgerMicro: string | null;
  readonly reason: 'status' | 'amount' | 'missing_credit';
}

export interface ProviderReconciliationReport {
  readonly supported: boolean;
  readonly checked: number;
  readonly mismatches: ProviderMismatch[];
  readonly lookupErrors: { eventId: string; error: string }[];
  readonly checkedAt: string;
}

/**
 * Compares our stored payment events and ledger credits against the provider's view.
 * Read-only: it never credits, refunds or mutates a balance. A mismatch is an operator task.
 *
 * Runs over events whose id starts with a numeric payment id (NowPayments); mock ids are skipped.
 */
export class ProviderReconciliationService {
  constructor(
    private readonly db: { pool: SqlClient },
    private readonly provider: PaymentProviderPort,
  ) {}

  async run(limit = 50): Promise<ProviderReconciliationReport> {
    const checkedAt = new Date().toISOString();
    if (!this.provider.getPayment) {
      return { supported: false, checked: 0, mismatches: [], lookupErrors: [], checkedAt };
    }

    const events = await this.db.pool.query(
      `SELECT id, status FROM payment_events ORDER BY received_at DESC LIMIT $1`,
      [limit],
    );

    const mismatches: ProviderMismatch[] = [];
    const lookupErrors: { eventId: string; error: string }[] = [];
    let checked = 0;

    for (const row of events.rows) {
      const paymentId = String(row.id).split(':')[0] ?? '';
      if (!/^\d+$/.test(paymentId)) continue;

      let provider: { status: string; paidMicro: bigint };
      try {
        provider = await this.provider.getPayment!(paymentId);
        checked += 1;
      } catch (error) {
        lookupErrors.push({
          eventId: row.id,
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }

      const ledger = await this.db.pool.query(
        `SELECT COALESCE(SUM(amount_micro), 0) AS total FROM ledger_entries
          WHERE kind = 'credit' AND ref = $1`,
        [`ipn:${row.id}`],
      );
      const ledgerMicro = BigInt(ledger.rows[0]?.total ?? '0');
      const creditable = CREDITABLE_STATUSES.has(provider.status as never);

      if (row.status === 'credited') {
        if (!creditable) {
          mismatches.push({
            eventId: row.id,
            providerStatus: provider.status,
            storedStatus: row.status,
            providerPaidMicro: provider.paidMicro.toString(),
            ledgerMicro: ledgerMicro.toString(),
            reason: 'status',
          });
        } else if (ledgerMicro !== provider.paidMicro) {
          mismatches.push({
            eventId: row.id,
            providerStatus: provider.status,
            storedStatus: row.status,
            providerPaidMicro: provider.paidMicro.toString(),
            ledgerMicro: ledgerMicro.toString(),
            reason: 'amount',
          });
        }
      } else if (creditable) {
        mismatches.push({
          eventId: row.id,
          providerStatus: provider.status,
          storedStatus: row.status,
          providerPaidMicro: provider.paidMicro.toString(),
          ledgerMicro: ledgerMicro === 0n ? null : ledgerMicro.toString(),
          reason: 'missing_credit',
        });
      }
    }

    const report: ProviderReconciliationReport = {
      supported: true,
      checked,
      mismatches,
      lookupErrors,
      checkedAt,
    };

    await this.db.pool.query(
      `INSERT INTO audit_log (id, actor_id, action, target, metadata)
       VALUES ($1, $2, 'reconciliation.provider', NULL, $3)`,
      [`audit_${randomUUID()}`, null, JSON.stringify(report)],
    );

    return report;
  }
}
