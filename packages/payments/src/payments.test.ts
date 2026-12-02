import { describe, expect, it } from 'vitest';
import { MockPaymentProvider } from './mock-provider';
import { NowPaymentsProvider } from './nowpayments';
import { hmacSha512Hex, stableStringify, verifyHmacSha512 } from './signature';

const secret = 'test-ipn-secret';
const event = {
  payment_id: 'pay_1',
  order_id: 'intent_1',
  price_amount: '12.500000',
  payment_status: 'finished',
  extra: { b: 2, a: 1 },
};
const raw = Buffer.from(JSON.stringify(event));

describe('stableStringify', () => {
  it('sorts keys recursively and drops whitespace', () => {
    expect(stableStringify({ b: 1, a: { d: 4, c: 3 } })).toBe('{"a":{"c":3,"d":4},"b":1}');
  });
});

describe('signature verification', () => {
  it('accepts a matching hmac and rejects tampering', () => {
    const signature = hmacSha512Hex(secret, stableStringify(event));
    expect(verifyHmacSha512(secret, stableStringify(event), signature)).toBe(true);
    expect(verifyHmacSha512(secret, stableStringify({ ...event, price_amount: '999' }), signature)).toBe(false);
    expect(verifyHmacSha512(secret, stableStringify(event), undefined)).toBe(false);
    expect(verifyHmacSha512(secret, stableStringify(event), 'short')).toBe(false);
  });
});

describe('MockPaymentProvider', () => {
  it('creates an invoice shaped like a real one', async () => {
    const provider = new MockPaymentProvider();
    const invoice = await provider.createInvoice({ intentId: 'intent_1', amountMicro: 5_000_000n });
    expect(invoice.id).toMatch(/^mock_inv_/);
    expect(invoice.amountMicro).toBe(5_000_000n);
  });

  it('normalises and verifies an IPN', () => {
    const provider = new MockPaymentProvider(secret);
    const signature = hmacSha512Hex(secret, stableStringify(event));
    expect(provider.verifyIpn(raw, signature)).toBe(true);
    expect(provider.verifyIpn(raw, 'deadbeef')).toBe(false);

    const normalized = provider.normalizeEvent(raw);
    expect(normalized).toMatchObject({
      eventId: 'pay_1:finished',
      intentId: 'intent_1',
      status: 'finished',
      paidMicro: 12_500_000n,
    });
  });
});

describe('NowPaymentsProvider', () => {
  it('verifies IPNs with the configured secret without network access', () => {
    const provider = new NowPaymentsProvider({ apiKey: 'k', ipnSecret: secret });
    const signature = hmacSha512Hex(secret, stableStringify(event));
    expect(provider.verifyIpn(raw, signature)).toBe(true);
    expect(provider.verifyIpn(raw, 'nope')).toBe(false);
    expect(provider.normalizeEvent(raw).paidMicro).toBe(12_500_000n);
  });
});
