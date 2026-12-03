/**
 * Session-auth failures (TD-6).
 *
 * A missing or expired cookie is not a bad API key, and clients branch on `code`. The shared error
 * enum in `@gateway/contracts` has no `unauthorized` code yet (`packages/contracts` is outside this
 * lane), so the code is defined here with the same envelope, status and type the contract would
 * assign it: 401, `authentication_error`, not retryable. `toErrorResponse` maps it like a
 * `GatewayError`, so the wire format is unchanged.
 */
export const SESSION_UNAUTHORIZED_CODE = 'unauthorized';

export interface SessionErrorBody {
  error: {
    message: string;
    type: string;
    code: string;
    details?: Record<string, unknown>;
  };
}

export class SessionUnauthorizedError extends Error {
  readonly httpStatus = 401;
  readonly type = 'authentication_error';
  readonly code = SESSION_UNAUTHORIZED_CODE;
  readonly retryable = false;

  constructor(
    message = 'Sign in required: no valid session',
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'SessionUnauthorizedError';
  }

  toJSON(): SessionErrorBody {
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

export function isSessionUnauthorized(value: unknown): value is SessionUnauthorizedError {
  return value instanceof SessionUnauthorizedError;
}
