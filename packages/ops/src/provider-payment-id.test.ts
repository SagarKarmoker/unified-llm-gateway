import { describe, expect, it } from 'vitest';
import { providerPaymentIdOf } from './provider-reconciliation';

/**
 * TD-34 regression guard: the provider status lookup is only valid for ids the provider issued.
 * A synthetic id sent to NowPayments comes back 404, which used to surface as an operator-facing
 * reconciliation error even though nothing is wrong with the money path.
 */
describe('providerPaymentIdOf', () => {
  it('accepts real NowPayments payment ids', () => {
    expect(providerPaymentIdOf('5994534438:finished')).toBe('5994534438');
    expect(providerPaymentIdOf('1723456789012:waiting')).toBe('1723456789012');
    expect(providerPaymentIdOf('1234')).toBe('1234');
  });

  it('rejects synthetic event refs from tests and the mock provider', () => {
    for (const eventId of [
      'evt_1b4e9c2a-0f7d-4c2e-9f6a-1d2c3b4a5e6f:finished',
      'evt:finished',
      'pay_1:finished',
      'mock_abc:finished',
      'ipn:5994534438',
      'intent_1:finished',
    ]) {
      expect(providerPaymentIdOf(eventId)).toBeNull();
    }
  });

  it('rejects ids that only look numeric', () => {
    expect(providerPaymentIdOf('0:finished')).toBeNull();
    expect(providerPaymentIdOf('007:finished')).toBeNull();
    expect(providerPaymentIdOf('12:finished')).toBeNull();
    expect(providerPaymentIdOf(':finished')).toBeNull();
    expect(providerPaymentIdOf('')).toBeNull();
    expect(providerPaymentIdOf(undefined)).toBeNull();
    expect(providerPaymentIdOf(42)).toBeNull();
  });
});
