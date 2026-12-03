import { randomUUID } from 'node:crypto';
import { GatewayError, usdToMicro } from '@gateway/contracts';
import type { LedgerPort, SqlClient } from '@gateway/ledger';
import { CREDITABLE_STATUSES, type PaymentProviderPort } from '@gateway/payments';
import { assertIpnReplayWindow, DEFAULT_IPN_MAX_AGE_SECONDS } from './replay-window';

/** Only the knobs the payment path reads; `SettingsService` satisfies it structurally. */
export interface PaymentSettingsPort {
  get(): Promise<{ minTopupMicro: string; ipnMaxAgeSeconds?: number }>;
}

export interface IpnResult {
  readonly credited: boolean;
  readonly duplicate: boolean;
  readonly review?: boolean;
  readonly amountMicro?: string;
}

/**
 * Top-up pipeline: intent → provider invoice → IPN → verify → credit exactly once.
 *
 * Ordering is deliberate: the ledger credit is idempotent on `ipn:<eventId>`, so a retry after a
 * crash between credit and event insert cannot double-credit. The event row is the audit trail.
 */
export class PaymentService {
  constructor(
    private readonly db: { pool: SqlClient },
    private readonly ledger: LedgerPort,
    private readonly provider: PaymentProviderPort,
    private readonly settings?: PaymentSettingsPort,
    private readonly allowLivePayments = false,
  ) {}

  async createIntent(userId: string, amountDecimal: string) {
    if (this.provider.environment === 'live' && !this.allowLivePayments) {
      throw new GatewayError('forbidden', 'Live payments are disabled on this deployment', {
        hint: 'Set ALLOW_LIVE_PAYMENTS=true on the production VM, or point NOWPAYMENTS_API_BASE at sandbox',
      });
    }
    const amountMicro = usdToMicro(amountDecimal);
    const minimum = BigInt((await this.settings?.get())?.minTopupMicro ?? '1000000');
    if (amountMicro < minimum) {
      throw new GatewayError('invalid_request', 'Top-up below the configured minimum', {
        minimumMicro: minimum.toString(),
      });
    }
    const intentId = `intent_${randomUUID()}`;

    await this.db.pool.query(
      `INSERT INTO payment_intents (id, user_id, amount_micro, provider, status)
       VALUES ($1, $2, $3, $4, 'pending')`,
      [intentId, userId, amountMicro.toString(), this.provider.id],
    );

    let invoice;
    try {
      invoice = await this.provider.createInvoice({ intentId, amountMicro });
    } catch (error) {
      // Never leave a pending intent behind for a failed invoice: mark it failed, surface 502.
      await this.db.pool.query(
        `UPDATE payment_intents SET status = 'failed', updated_at = now() WHERE id = $1`,
        [intentId],
      );
      console.error('payment_invoice_failed', {
        provider: this.provider.id,
        intentId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new GatewayError('provider_unavailable', 'Payment provider unavailable', {
        provider: this.provider.id,
      });
    }

    await this.db.pool.query(
      `UPDATE payment_intents SET external_id = $2, updated_at = now() WHERE id = $1`,
      [intentId, invoice.id],
    );

    return {
      intentId,
      provider: this.provider.id,
      externalId: invoice.id,
      amountMicro: amountMicro.toString(),
      payAddress: invoice.payAddress,
      invoiceUrl: invoice.invoiceUrl,
      expiresAt: invoice.expiresAt,
    };
  }

  async handleIpn(rawBody: Buffer, signature: string | undefined): Promise<IpnResult> {
    if (!this.provider.verifyIpn(rawBody, signature)) {
      throw new GatewayError('payment_signature_invalid', 'Invalid IPN signature');
    }

    const event = this.provider.normalizeEvent(rawBody);

    // TD-31: a valid signature only proves the payload came from the provider, not that it is
    // fresh. Reject a stale event before the credit path; the unique event id stays the gate for
    // an exact redelivery (which is legitimate and answers 200 as a duplicate).
    const maxAgeSeconds =
      (await this.settings?.get())?.ipnMaxAgeSeconds ?? DEFAULT_IPN_MAX_AGE_SECONDS;
    assertIpnReplayWindow(event.raw, maxAgeSeconds);

    const seen = await this.db.pool.query(`SELECT 1 FROM payment_events WHERE id = $1`, [
      event.eventId,
    ]);
    if (seen.rows.length > 0) {
      return { credited: false, duplicate: true };
    }

    const intent = await this.db.pool.query(
      `SELECT id, user_id, amount_micro, status FROM payment_intents WHERE id = $1`,
      [event.intentId],
    );
    if (intent.rows.length === 0) {
      throw new GatewayError('invalid_request', 'Unknown payment intent', { intentId: event.intentId });
    }
    const row = intent.rows[0];

    if (!CREDITABLE_STATUSES.has(event.status)) {
      const first = await this.recordEvent(
        event,
        row.status === 'pending' ? event.status : row.status,
      );
      return { credited: false, duplicate: !first };
    }

    if (event.paidMicro !== BigInt(row.amount_micro)) {
      // Never guess on money: record it and hand it to the review queue.
      const first = await this.recordEvent(event, 'review');
      if (!first) return { credited: false, duplicate: true };
      await this.audit('payment.amount_mismatch', row.user_id, {
        intentId: event.intentId,
        expectedMicro: String(row.amount_micro),
        paidMicro: event.paidMicro.toString(),
      });
      return { credited: false, duplicate: false, review: true };
    }

    // Credit before the event row so a crash cannot lose money: the ledger is idempotent on
    // `ipn:<eventId>`, and a provider retry will insert the missing event and audit row.
    await this.ledger.credit({
      userId: row.user_id,
      amountMicro: event.paidMicro,
      source: 'topup',
      ref: `ipn:${event.eventId}`,
    });

    // Conditional insert is the concurrency gate: exactly one delivery sees `true`, so the
    // audit row and intent update happen once even when the provider retries in parallel.
    const first = await this.recordEvent(event, 'credited');
    if (!first) return { credited: false, duplicate: true };

    await this.db.pool.query(
      `UPDATE payment_intents SET status = 'finished', updated_at = now() WHERE id = $1`,
      [event.intentId],
    );
    await this.audit('payment.credited', row.user_id, {
      intentId: event.intentId,
      eventId: event.eventId,
      amountMicro: event.paidMicro.toString(),
    });

    return { credited: true, duplicate: false, amountMicro: event.paidMicro.toString() };
  }

  /** Returns true only for the delivery that inserted the row (the replay gate). */
  private async recordEvent(
    event: { eventId: string; intentId: string; status: string; raw: unknown },
    status: string,
  ): Promise<boolean> {
    const result = await this.db.pool.query(
      `INSERT INTO payment_events (id, payment_intent_id, status, raw_payload)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
      [event.eventId, event.intentId, status, JSON.stringify(event.raw)],
    );
    return (result.rowCount ?? 0) === 1;
  }

  private async audit(
    action: string,
    userId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await this.db.pool.query(
      `INSERT INTO audit_log (id, actor_id, action, target, metadata)
       VALUES ($1, $2, $3, $4, $5)`,
      [`audit_${randomUUID()}`, null, action, userId, JSON.stringify(metadata)],
    );
  }
}
