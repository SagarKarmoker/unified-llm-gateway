import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { auth } from '@gateway/auth';
import { GatewayError } from '@gateway/contracts';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';

export interface SessionContext {
  user: { id: string; email: string; name: string; role?: string | null };
  session: { id: string; expiresAt: Date };
}

/** Session-cookie auth for console/admin routes. */
@Injectable()
export class SessionGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & SessionContext>();
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) throw new GatewayError('invalid_api_key', 'Authentication required');

    request.user = session.user as unknown as SessionContext['user'];
    request.session = session.session as unknown as SessionContext['session'];
    return true;
  }
}
