import { MockPaymentProvider } from './mock-provider';
import { NowPaymentsProvider } from './nowpayments';
import type { PaymentProviderPort } from './types';

export interface PaymentProviderConfig {
  readonly provider: 'auto' | 'mock' | 'nowpayments';
  readonly apiKey?: string;
  readonly ipnSecret?: string;
  readonly apiBase?: string;
  readonly mockSecret?: string;
}

/**
 * Single place that decides which payment provider this process talks to.
 * `auto` uses NowPayments only when both credentials exist.
 */
export function createPaymentProvider(config: PaymentProviderConfig): PaymentProviderPort {
  if (config.provider === 'mock') {
    return new MockPaymentProvider(config.mockSecret ?? 'mock-ipn-secret');
  }

  const configured = Boolean(config.apiKey && config.ipnSecret);
  if (config.provider === 'nowpayments' && !configured) {
    throw new Error('PAYMENTS_PROVIDER=nowpayments requires NOWPAYMENTS_API_KEY and NOWPAYMENTS_IPN_SECRET');
  }
  if (config.provider === 'auto' && !configured) {
    return new MockPaymentProvider(config.mockSecret ?? 'mock-ipn-secret');
  }

  return new NowPaymentsProvider({
    apiKey: config.apiKey!,
    ipnSecret: config.ipnSecret!,
    ...(config.apiBase ? { apiBase: config.apiBase } : {}),
  });
}
