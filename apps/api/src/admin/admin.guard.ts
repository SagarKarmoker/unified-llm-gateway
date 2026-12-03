import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { auth } from '@gateway/auth';
import { GatewayError } from '@gateway/contracts';
import { fromNodeHeaders } from 'better-auth/node';
import { SessionUnauthorizedError } from '../common/session-error';
import type { Request } from 'express';

export interface AdminContext {
  user: { id: string; email: string; name: string; role?: string | null };
}

/** Session auth plus a server-side role check. Role is never read from the request body. */
@Injectable()
export class AdminGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & AdminContext>();
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    // Same taxonomy as SessionGuard: no session is `unauthorized`, a non-admin role is `forbidden`.
    if (!session) {
      throw new SessionUnauthorizedError('Admin session missing or expired: sign in required');
    }
    if (session.user.role !== 'admin') {
      throw new GatewayError('forbidden', 'Admin role required');
    }
    request.user = session.user as unknown as AdminContext['user'];
    return true;
  }
}
