import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { auth } from '@gateway/auth';
import { fromNodeHeaders } from 'better-auth/node';
import { SessionUnauthorizedError } from '../common/session-error';
import type { Request } from 'express';

export interface SessionContext {
  user: {
    id: string;
    email: string;
    name: string;
    role?: string | null;
    disabled?: boolean | null;
  };
  session: { id: string; expiresAt: Date };
}

/** Session-cookie auth for console/admin routes. */
@Injectable()
export class SessionGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & SessionContext>();
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    // TD-6: a missing/expired cookie is `unauthorized`, not `invalid_api_key` — no API key was
    // ever presented, and the console client re-authenticates instead of rotating a key.
    if (!session) {
      throw new SessionUnauthorizedError('Sign in required: session missing or expired', {
        hint: 'POST /api/auth/sign-in/email and retry with the session cookie',
      });
    }

    if (session.user.disabled) {
      throw new SessionUnauthorizedError('This account has been disabled by an administrator', {
        hint: 'Contact the platform owner if you believe this is a mistake',
      });
    }

    request.user = session.user as unknown as SessionContext['user'];
    request.session = session.session as unknown as SessionContext['session'];
    return true;
  }
}
