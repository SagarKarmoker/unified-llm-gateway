import { HttpException } from '@nestjs/common';
import { isGatewayError } from '@gateway/contracts';
import { isSessionUnauthorized, type SessionErrorBody } from './session-error';

export interface ErrorResponse {
  readonly status: number;
  /** Gateway envelope. `code` is a plain string so `unauthorized` (TD-6) can join the taxonomy
   *  before the shared enum does. */
  readonly body: SessionErrorBody;
}

/**
 * Pure mapping from any thrown value to the public error shape.
 * Keeping this pure makes the contract testable without booting Nest.
 */
export function toErrorResponse(exception: unknown): ErrorResponse {
  if (isGatewayError(exception)) {
    return { status: exception.httpStatus, body: exception.toJSON() };
  }

  // TD-6: session failures carry the `unauthorized` code (see `session-error.ts`).
  if (isSessionUnauthorized(exception)) {
    return { status: exception.httpStatus, body: exception.toJSON() };
  }

  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const body = exception.getResponse();
    const message =
      typeof body === 'string'
        ? body
        : ((body as { message?: string | string[] }).message ?? exception.message);
    return {
      status,
      body: {
        error: {
          message: Array.isArray(message) ? message.join('; ') : message,
          type: status >= 500 ? 'server_error' : 'invalid_request_error',
          code: 'invalid_request',
        },
      },
    };
  }

  return {
    status: 500,
    body: { error: { message: 'Internal server error', type: 'server_error', code: 'internal_error' } },
  };
}
