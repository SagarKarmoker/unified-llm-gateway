import { usdToMicro } from '@gateway/contracts';
import { stableStringify, verifyHmacSha512 } from './signature';
import type { Invoice, NormalizedPaymentEvent, PaymentProviderPort } from './types';

export interface NowPaymentsConfig {
  readonly apiKey: string;
  readonly ipnSecret: string;
  readonly apiBase?: string;
}

/**
 * NowPayments hosted invoice + IPN. `verifyIpn` and `normalizeEvent` are pure and covered by
 * tests; `createInvoice` is the network call that needs sandbox credentials (open decision D11).
 */
export class NowPaymentsProvider implements PaymentProviderPort {
  readonly id = 'nowpayments';
  readonly environment: 'sandbox' | 'live';
  private readonly apiBase: string;

  constructor(private readonly config: NowPaymentsConfig) {
    this.apiBase = config.apiBase ?? 'https://api-sandbox.nowpayments.io/v1';
    this.environment = this.apiBase.includes('sandbox') ? 'sandbox' : 'live';
  }

  async createInvoice(input: { intentId: string; amountMicro: bigint }): Promise<Invoice> {
    const response = await fetch(`${this.apiBase}/invoice`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': this.config.apiKey },
      body: JSON.stringify({
        price_amount: (Number(input.amountMicro) / 1_000_000).toFixed(6),
        price_currency: 'usd',
        order_id: input.intentId,
        order_description: 'Unified LLM Gateway credit top-up',
        ipn_callback_url: process.env.NOWPAYMENTS_IPN_URL,
      }),
    });
    if (!response.ok) {
      throw new Error(`NowPayments invoice failed: ${response.status} ${await response.text()}`);
    }
    const body = (await response.json()) as {
      id: string;
      invoice_url?: string;
      pay_address?: string;
      expiration_estimate_date?: string;
    };
    return {
      id: body.id,
      amountMicro: input.amountMicro,
      payAddress: body.pay_address ?? '',
      ...(body.invoice_url ? { invoiceUrl: body.invoice_url } : {}),
      expiresAt: body.expiration_estimate_date ?? new Date(Date.now() + 30 * 60_000).toISOString(),
    };
  }

  verifyIpn(rawBody: Buffer, signature: string | undefined): boolean {
    try {
      const payload = JSON.parse(rawBody.toString('utf8'));
      return verifyHmacSha512(this.config.ipnSecret, stableStringify(payload), signature);
    } catch {
      return false;
    }
  }

  async getPayment(paymentId: string): Promise<{ status: string; paidMicro: bigint }> {
    const response = await fetch(`${this.apiBase}/payment/${encodeURIComponent(paymentId)}`, {
      headers: { 'x-api-key': this.config.apiKey },
    });
    if (!response.ok) {
      throw new Error(`NowPayments payment lookup failed: ${response.status} ${await response.text()}`);
    }
    const body = (await response.json()) as { payment_status: string; price_amount: string | number };
    return { status: body.payment_status, paidMicro: usdToMicro(String(body.price_amount)) };
  }

  normalizeEvent(rawBody: Buffer): NormalizedPaymentEvent {
    const raw = JSON.parse(rawBody.toString('utf8')) as {
      payment_id: string | number;
      order_id: string;
      price_amount: string | number;
      payment_status: NormalizedPaymentEvent['status'];
    };
    return {
      eventId: `${raw.payment_id}:${raw.payment_status}`,
      intentId: raw.order_id,
      status: raw.payment_status,
      paidMicro: usdToMicro(String(raw.price_amount)),
      raw,
    };
  }
}
