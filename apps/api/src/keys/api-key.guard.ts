import { CanActivate, ExecutionContext, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApiKeyService } from '@gateway/auth';
import { GatewayError } from '@gateway/contracts';
import type { Request } from 'express';
import { API_KEYS } from '../tokens';

export const SCOPES_METADATA = 'required_scopes';
export const RequireScopes = (...scopes: string[]) => SetMetadata(SCOPES_METADATA, scopes);

export interface ApiKeyContext {
  apiKeyId: string;
  userId: string;
  scopes: string[];
}

/** Bearer API-key auth for the public /v1 surface. */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    @Inject(API_KEYS) private readonly keys: ApiKeyService,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & ApiKeyContext>();
    const header = request.headers.authorization;
    const secret = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
    if (!secret) throw new GatewayError('invalid_api_key', 'Missing API key');

    const key = await this.keys.verify(secret);
    if (!key) throw new GatewayError('invalid_api_key', 'Invalid or revoked API key');

    const required = this.reflector.getAllAndOverride<string[]>(SCOPES_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (required?.length && !required.every((scope) => key.scopes.includes(scope))) {
      throw new GatewayError('model_not_allowed', 'API key is missing the required scope');
    }

    request.apiKeyId = key.id;
    request.userId = key.userId;
    request.scopes = key.scopes;
    return true;
  }
}
