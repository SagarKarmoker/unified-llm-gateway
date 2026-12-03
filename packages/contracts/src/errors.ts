/** Stable machine-readable error codes. Clients branch on these, never on messages. */
export const GATEWAY_ERROR_CODES = [
  'invalid_request',
  'invalid_api_key',
  'unauthorized',
  'insufficient_credits',
  'model_not_allowed',
  'forbidden',
  'rate_limit_exceeded',
  'client_closed_request',
  'provider_unavailable',
  'upstream_timeout',
  'payment_signature_invalid',
  'pricing_not_configured',
  'internal_error',
] as const;

export type GatewayErrorCode = (typeof GATEWAY_ERROR_CODES)[number];

export interface GatewayErrorSpec {
  readonly httpStatus: number;
  readonly type: string;
  readonly retryable: boolean;
}

export const GATEWAY_ERROR_SPECS: Record<GatewayErrorCode, GatewayErrorSpec> = {
  invalid_request: { httpStatus: 400, type: 'invalid_request_error', retryable: false },
  invalid_api_key: { httpStatus: 401, type: 'authentication_error', retryable: false },
  unauthorized: { httpStatus: 401, type: 'authentication_error', retryable: false },
  insufficient_credits: { httpStatus: 402, type: 'billing_error', retryable: false },
  model_not_allowed: { httpStatus: 403, type: 'permission_error', retryable: false },
  forbidden: { httpStatus: 403, type: 'permission_error', retryable: false },
  rate_limit_exceeded: { httpStatus: 429, type: 'rate_limit_error', retryable: true },
  client_closed_request: { httpStatus: 499, type: 'client_error', retryable: false },
  provider_unavailable: { httpStatus: 502, type: 'upstream_error', retryable: true },
  upstream_timeout: { httpStatus: 503, type: 'upstream_error', retryable: true },
  payment_signature_invalid: { httpStatus: 401, type: 'authentication_error', retryable: false },
  pricing_not_configured: { httpStatus: 503, type: 'configuration_error', retryable: false },
  internal_error: { httpStatus: 500, type: 'server_error', retryable: true },
};

export class GatewayError extends Error {
  readonly httpStatus: number;
  readonly type: string;
  readonly retryable: boolean;

  constructor(
    readonly code: GatewayErrorCode,
    message?: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = 'GatewayError';
    const spec = GATEWAY_ERROR_SPECS[code];
    this.httpStatus = spec.httpStatus;
    this.type = spec.type;
    this.retryable = spec.retryable;
  }

  toJSON(): { error: { message: string; type: string; code: GatewayErrorCode; details?: Record<string, unknown> } } {
    return {
      error: {
        message: this.message,
        type: this.type,
        code: this.code,
        ...(this.details ? { details: this.details } : {}),
      },
    };
  }
}

export function isGatewayError(value: unknown): value is GatewayError {
  return value instanceof GatewayError;
}
