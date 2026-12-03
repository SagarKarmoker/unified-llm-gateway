import { CanActivate, ExecutionContext, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GatewayError } from '@gateway/contracts';
import type { RateLimitDecision, RateLimitPolicy } from '@gateway/ratelimit';
import { SettingsService } from '../admin/settings.service';
import type { Request } from 'express';
import { RATE_LIMITER } from '../tokens';

export const RATE_LIMIT_METADATA = 'rate_limit_cost';
/** Per-route weight, e.g. chat costs more than a model listing. */
export const RateLimitCost = (cost: number) => SetMetadata(RATE_LIMIT_METADATA, cost);

export interface RateLimiterPort {
  consume(key: string, cost: number, policy: RateLimitPolicy): Promise<RateLimitDecision>;
}

/** Runs after ApiKeyGuard: buckets are keyed by API key id, not by IP. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    @Inject(RATE_LIMITER) private readonly limiter: RateLimiterPort,
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<
      Request & { apiKeyId?: string; user?: { id: string } }
    >();
    // Session-authenticated routes (console playground) have no key: bucket per user instead.
    const key = request.apiKeyId ?? (request.user ? `session:${request.user.id}` : undefined);
    if (!key) return true; // fail open if guard order changes; the auth guard owns auth

    const cost =
      this.reflector.getAllAndOverride<number>(RATE_LIMIT_METADATA, [
        context.getHandler(),
        context.getClass(),
      ]) ?? 1;

    // Limits are admin-editable; read them per request (SettingsService caches briefly).
    const settings = await this.settings.get();
    const decision = await this.limiter.consume(key, cost, {
      burst: settings.rateLimitBurst,
      perMinute: settings.rateLimitPerMinute,
    });
    const response = context.switchToHttp().getResponse<{ setHeader: (k: string, v: string) => void }>();
    response.setHeader('x-ratelimit-limit', String(decision.limit));
    response.setHeader('x-ratelimit-remaining', String(decision.remaining));

    if (!decision.allowed) {
      const retryAfterSec = Math.ceil(decision.retryAfterMs / 1000);
      response.setHeader('retry-after', String(retryAfterSec));
      throw new GatewayError('rate_limit_exceeded', 'Rate limit exceeded', {
        retryAfterSeconds: retryAfterSec,
      });
    }
    return true;
  }
}
