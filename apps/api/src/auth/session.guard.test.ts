import { describe, expect, it, vi } from 'vitest';
import { toErrorResponse } from '../common/error-mapper';
import { SessionGuard } from './session.guard';

// `@gateway/auth` fails fast without DATABASE_URL at import time; the guard only needs the port.
const mocks = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('@gateway/auth', () => ({ auth: { api: { getSession: mocks.getSession } } }));

function contextFor(headers: Record<string, string> = {}): any {
  const request = { headers };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => undefined,
    getClass: () => undefined,
    request,
  };
}

const session = {
  user: { id: 'user_1', email: 'user_1@test.local', name: 'Session User', role: null },
  session: { id: 'session_1', expiresAt: new Date('2030-01-01T00:00:00.000Z') },
};

describe('SessionGuard', () => {
  it('attaches the session user on success', async () => {
    mocks.getSession.mockResolvedValueOnce(session);
    const context = contextFor({ cookie: 'better-auth.session_token=abc' });

    expect(await new SessionGuard().canActivate(context)).toBe(true);
    expect(context.request.user.id).toBe('user_1');
    expect(context.request.session.id).toBe('session_1');
  });

  // TD-6: a missing cookie is not an API-key failure, and the wire format says so.
  it('rejects a disabled account even with a valid cookie', async () => {
    mocks.getSession.mockResolvedValueOnce({
      ...session,
      user: { ...session.user, disabled: true },
    });

    const failure = await new SessionGuard()
      .canActivate(contextFor({ cookie: 'better-auth.session_token=abc' }))
      .catch((error: unknown) => error);

    expect(failure).toMatchObject({ code: 'unauthorized', httpStatus: 401 });
    expect((failure as Error).message).toMatch(/disabled/i);
  });

  it('rejects a missing session as unauthorized, not invalid_api_key', async () => {
    mocks.getSession.mockResolvedValueOnce(null);

    const failure = await new SessionGuard()
      .canActivate(contextFor())
      .catch((error: unknown) => error);

    expect(failure).toMatchObject({
      code: 'unauthorized',
      httpStatus: 401,
      type: 'authentication_error',
    });
    expect((failure as Error).message).toMatch(/session/i);

    const mapped = toErrorResponse(failure);
    expect(mapped.status).toBe(401);
    expect(mapped.body.error.code).toBe('unauthorized');
    expect(mapped.body.error.type).toBe('authentication_error');
  });

  it('rejects an expired session the same way (the auth layer returns no session)', async () => {
    mocks.getSession.mockResolvedValueOnce(null);
    await expect(new SessionGuard().canActivate(contextFor())).rejects.toMatchObject({
      code: 'unauthorized',
    });
  });
});
