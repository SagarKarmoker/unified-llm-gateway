export interface Invoice {
  readonly id: string;
  readonly amountMicro: bigint;
  /** On-chain address when the provider returns one. */
  readonly payAddress: string;
  /** Hosted checkout URL (NowPayments returns this instead of an address). */
  readonly invoiceUrl?: string;
  readonly expiresAt: string;
}

export interface NormalizedPaymentEvent {
  /** Stable per event: provider payment id + status. */
  readonly eventId: string;
  /** Our payment intent id (sent to the provider as order id). */
  readonly intentId: string;
  readonly status:
    | 'waiting'
    | 'confirming'
    | 'confirmed'
    | 'sending'
    | 'partially_paid'
    | 'finished'
    | 'failed'
    | 'expired'
    | 'refunded';
  /** Amount the provider says was paid, in micro-USD. */
  readonly paidMicro: bigint;
  readonly raw: unknown;
}

export interface PaymentProviderPort {
  readonly id: string;
  /** Where this provider instance points: mock, sandbox or live money. */
  readonly environment?: 'mock' | 'sandbox' | 'live';
  createInvoice(input: { intentId: string; amountMicro: bigint }): Promise<Invoice>;
  /** Constant-time signature verification over the raw body. */
  verifyIpn(rawBody: Buffer, signature: string | undefined): boolean;
  normalizeEvent(rawBody: Buffer): NormalizedPaymentEvent;
  /** Provider-side status lookup, when the provider supports it (used by reconciliation). */
  getPayment?(paymentId: string): Promise<{ status: string; paidMicro: bigint }>;
}

/** Statuses that mean "money is ours" and may be credited exactly once. */
export const CREDITABLE_STATUSES: ReadonlySet<NormalizedPaymentEvent['status']> = new Set([
  'confirmed',
  'finished',
]);
