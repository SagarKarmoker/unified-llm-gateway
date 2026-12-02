import { randomUUID } from 'node:crypto';
import { usdToMicro } from '@gateway/contracts';
import { stableStringify, verifyHmacSha512 } from './signature';
import type { Invoice, NormalizedPaymentEvent, PaymentProviderPort } from './types';

/**
 * Deterministic provider for local dev, CI and the smoke script. Signed the same way as
 * the real provider so the verification path is exercised end to end.
 */
export class MockPaymentProvider implements PaymentProviderPort {
  readonly id = 'mock-payments';
  readonly environment = 'mock' as const;

  constructor(private readonly secret = 'mock-ipn-secret') {}

  async createInvoice(input: { intentId: string; amountMicro: bigint }): Promise<Invoice> {
    return {
      id: `mock_inv_${randomUUID()}`,
      amountMicro: input.amountMicro,
      payAddress: `mock-address:${input.intentId}`,
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    };
  }

  verifyIpn(rawBody: Buffer, signature: string | undefined): boolean {
    try {
      const payload = JSON.parse(rawBody.toString('utf8'));
      return verifyHmacSha512(this.secret, stableStringify(payload), signature);
    } catch {
      return false;
    }
  }

  normalizeEvent(rawBody: Buffer): NormalizedPaymentEvent {
    const raw = JSON.parse(rawBody.toString('utf8')) as {
      payment_id: string;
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
