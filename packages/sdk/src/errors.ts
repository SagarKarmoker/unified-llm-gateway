/**
 * The single error type this client throws.
 *
 * Everything that can go wrong on a call — a non-2xx response, a body that is not the documented
 * JSON, a transport failure — arrives as a `GatewayApiError` so callers never have to branch on
 * `response.ok` or guess whether a rejection is a network problem or a billing rejection.
 *
 * `status` is the HTTP status, or `0` when no response was received (transport/DNS/abort).
 * `code` is the machine-readable code from the API's `{ "error": { "code": ..., "message": ... } }`
 * envelope, so `error.code === 'insufficient_credits'` works exactly as it does server-side.
 */
export interface GatewayApiErrorOptions {
  /** HTTP status, or `0` when the request never produced a response. */
  readonly status: number;
  /** Machine-readable code, e.g. `insufficient_credits`, `rate_limited`, `network_error`. */
  readonly code: string;
  /** Human-readable message from the API, or a synthesized one for transport failures. */
  readonly message: string;
  /** `error.details` when the API included it; never contains secrets. */
  readonly details?: Record<string, unknown>;
  /** `x-request-id` of the failing request, when the API echoed one. */
  readonly requestId?: string;
  /** Original thrown value, for `cause`-style debugging. */
  readonly cause?: unknown;
}

export class GatewayApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;
  readonly requestId?: string;

  constructor(options: GatewayApiErrorOptions) {
    super(options.message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'GatewayApiError';
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
    this.requestId = options.requestId;
  }

  /** True when retrying the same request could succeed (429, 5xx, transport failure). */
  get retryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }

  /** JSON body shape the API would return for this error — handy in logs and test fixtures. */
  toJSON(): { error: { code: string; message: string; status: number } } {
    return { error: { code: this.code, message: this.message, status: this.status } };
  }
}

export function isGatewayApiError(value: unknown): value is GatewayApiError {
  return value instanceof GatewayApiError;
}
