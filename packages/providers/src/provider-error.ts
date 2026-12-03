import { GatewayError, type GatewayErrorCode } from '@gateway/contracts';

/**
 * A request the adapter refuses to send: either the caller asked for something the adapter does
 * not normalise (`unsupported_option`) or the value itself is invalid (`invalid_option`).
 *
 * Both map to the stable gateway code `invalid_request`, so clients can branch on one code while
 * `details.option` tells them which field to fix.
 */
export class ProviderRequestError extends GatewayError {
  constructor(
    readonly option: string,
    message: string,
    readonly providerId?: string,
  ) {
    super('invalid_request', message, {
      option,
      ...(providerId ? { provider: providerId } : {}),
    });
    this.name = 'ProviderRequestError';
  }
}

/**
 * Status → stable gateway code. Deliberately coarse: the wire status and a short body excerpt live
 * in `details`, while clients see the same taxonomy for every provider.
 *
 * - 400/406/415/422: our request shape is wrong → `invalid_request`
 * - 404: the provider does not serve the model → `model_not_allowed`
 * - 408/504: slow upstream → `upstream_timeout`
 * - 401/403/429/5xx: provider-side failure (credentials, quota, capacity) → `provider_unavailable`
 */
export function gatewayCodeForStatus(status: number): GatewayErrorCode {
  if (status === 404) return 'model_not_allowed';
  if (status === 408 || status === 504) return 'upstream_timeout';
  if (status === 400 || status === 406 || status === 415 || status === 422) return 'invalid_request';
  return 'provider_unavailable';
}

/** An upstream HTTP error with the provider, status and a bounded body excerpt preserved. */
export class ProviderHttpError extends GatewayError {
  constructor(
    readonly providerId: string,
    readonly status: number,
    body: string,
  ) {
    super(gatewayCodeForStatus(status), `provider ${providerId} returned ${status}: ${body.slice(0, 200)}`, {
      provider: providerId,
      status,
    });
    this.name = 'ProviderHttpError';
  }
}

/** Abort-shaped errors from `AbortSignal.timeout` (DOMException) or socket-level timeouts. */
export function isTimeoutError(error: unknown): boolean {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError') return true;
    if ((error as { code?: unknown }).code === 'ETIMEDOUT') return true;
  }
  return false;
}

/** True when the caller's own signal caused the abort, so it must not be reported as an upstream fault. */
export function isCallerAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}
