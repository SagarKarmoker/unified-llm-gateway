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
  /** Events scanned but not looked up because their ref is not a real provider payment id. */
  readonly skipped: number;
  readonly mismatches: ProviderMismatch[];
  readonly lookupErrors: { eventId: string; error: string }[];
  readonly checkedAt: string;
}

/** Prefixes used by synthetic/test refs (`evt_*`, mock provider ids, internal request ids). */
const SYNTHETIC_PREFIXES = [
  'evt_',
  'evt-',
  'pay_',
  'mock_',
  'mock-',
  'test_',
  'test-',
  'intent_',
  'req_',
  'ipn_',
  'usage_',
  'audit_',
] as const;

/**
 * TD-34: only ask the provider about refs it actually issued.
 *
 * Event ids are `${paymentId}:${status}`. NowPayments payment ids are positive integers with no
 * leading zeros and at least four digits; everything else (`evt_1234:finished`, `pay_1:finished`,
 * bare `mock` ids) is ours, so a lookup would come back 404 and pollute the operator report as a
 * false mismatch. Returns the payment id, or null when the ref is not provider-issued.
 */
export function providerPaymentIdOf(eventId: unknown): string | null {
  if (typeof eventId !== 'string') return null;
  const head = eventId.split(':')[0] ?? '';
  if (!head) return null;
  if (SYNTHETIC_PREFIXES.some((prefix) => head.toLowerCase().startsWith(prefix))) return null;
  return /^[1-9]\d{3,}$/.test(head) ? head : null;
}

/**
 * Compares our stored payment events and ledger credits against the provider's view.
 * Read-only: it never credits, refunds or mutates a balance. A mismatch is an operator task.
 *
 * Only events whose ref is a real provider payment id are looked up; synthetic/test refs are
 * counted in `skipped` rather than reported as 404s (TD-34). `limit` bounds the events scanned.
 */
export class ProviderReconciliationService {
  constructor(
    private readonly db: { pool: SqlClient },
    private readonly provider: PaymentProviderPort,
  ) {}

  async run(limit = 50): Promise<ProviderReconciliationReport> {
    const checkedAt = new Date().toISOString();
    if (!this.provider.getPayment) {
      return { supported: false, checked: 0, skipped: 0, mismatches: [], lookupErrors: [], checkedAt };
    }

    const events = await this.db.pool.query(
      `SELECT id, status FROM payment_events ORDER BY received_at DESC LIMIT $1`,
      [limit],
    );

    const mismatches: ProviderMismatch[] = [];
    const lookupErrors: { eventId: string; error: string }[] = [];
    let checked = 0;
    let skipped = 0;

    for (const row of events.rows) {
      const paymentId = providerPaymentIdOf(row.id);
      if (!paymentId) {
        skipped += 1;
        continue;
      }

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
      skipped,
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
