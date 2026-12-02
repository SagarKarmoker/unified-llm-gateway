import { describe, expect, it } from 'vitest';
import { createPaymentProvider } from './factory';
import { MockPaymentProvider } from './mock-provider';
import { NowPaymentsProvider } from './nowpayments';

const creds = { apiKey: 'k', ipnSecret: 's' };

describe('createPaymentProvider', () => {
  it('falls back to mock when auto has no credentials', () => {
    const provider = createPaymentProvider({ provider: 'auto' });
    expect(provider).toBeInstanceOf(MockPaymentProvider);
    expect(provider.environment).toBe('mock');
  });

  it('uses NowPayments for auto when credentials exist', () => {
    const provider = createPaymentProvider({ provider: 'auto', ...creds });
    expect(provider).toBeInstanceOf(NowPaymentsProvider);
    expect(provider.environment).toBe('sandbox');
  });

  it('honours the explicit mock switch even with credentials', () => {
    expect(createPaymentProvider({ provider: 'mock', ...creds })).toBeInstanceOf(MockPaymentProvider);
  });

  it('refuses nowpayments without credentials', () => {
    expect(() => createPaymentProvider({ provider: 'nowpayments' })).toThrow(/requires/);
  });

  it('maps the base url to the environment flag', () => {
    const live = createPaymentProvider({
      provider: 'nowpayments',
      ...creds,
      apiBase: 'https://api.nowpayments.io/v1',
    });
    expect(live.environment).toBe('live');
  });
});
