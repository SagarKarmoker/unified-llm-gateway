import { describe, expect, it } from 'vitest';
import {
  GATEWAY_ERROR_CODES,
  GATEWAY_ERROR_SPECS,
  GatewayError,
  isGatewayError,
} from './errors';

describe('error taxonomy', () => {
  it('maps every code to a spec', () => {
    for (const code of GATEWAY_ERROR_CODES) {
      expect(GATEWAY_ERROR_SPECS[code]).toBeDefined();
      expect(GATEWAY_ERROR_SPECS[code].httpStatus).toBeGreaterThanOrEqual(400);
    }
  });

  it('exposes stable http statuses for the money path', () => {
    expect(GATEWAY_ERROR_SPECS.insufficient_credits.httpStatus).toBe(402);
    expect(GATEWAY_ERROR_SPECS.invalid_api_key.httpStatus).toBe(401);
    expect(GATEWAY_ERROR_SPECS.provider_unavailable.httpStatus).toBe(502);
    expect(GATEWAY_ERROR_SPECS.payment_signature_invalid.httpStatus).toBe(401);
  });

  it('serialises to the public error shape', () => {
    const error = new GatewayError('insufficient_credits', 'Balance too low', { required: 10 });
    expect(error.httpStatus).toBe(402);
    expect(error.toJSON()).toEqual({
      error: {
        message: 'Balance too low',
        type: 'billing_error',
        code: 'insufficient_credits',
        details: { required: 10 },
      },
    });
  });

  it('guards with isGatewayError', () => {
    expect(isGatewayError(new GatewayError('internal_error'))).toBe(true);
    expect(isGatewayError(new Error('nope'))).toBe(false);
  });
});
