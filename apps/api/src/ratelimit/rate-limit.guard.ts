import { CanActivate, ExecutionContext, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GatewayError } from '@gateway/contracts';
import type { RateLimitDecision, RateLimitPolicy } from '@gateway/ratelimit';
import { SettingsService } from '../admin/settings.service';
import type { Request } from 'express';
import { RATE_LIMITER } from '../tokens';
import { setRateLimitHeaders, type HeaderWriter } from './rate-limit-headers';

export const RATE_LIMIT_METADATA = 'rate_limit_cost';
/** Per-route weight, e.g. chat costs more than a model listing. */
export const RateLimitCost = (cost: number) => SetMetadata(RATE_LIMIT_METADATA, cost);

export const RATE_LIMIT_BUCKET_METADATA = 'rate_limit_bucket';

/**
 * Which budget a route spends:
 * - `session` (default): the `/v1` per-key bucket, or per-user for session-authenticated console
 *   routes that carry no API key.
 * - `admin`: a separate, tighter bucket for the admin surface, so console/playground traffic
 *   cannot eat the budget that guards ledger inspection and adjustments (TD-20).
 */
export type RateLimitBucketName = 'session' | 'admin';

export const RateLimitBucket = (bucket: RateLimitBucketName) =>
  SetMetadata(RATE_LIMIT_BUCKET_METADATA, bucket);

export interface RateLimiterPort {
  consume(key: string, cost: number, policy: RateLimitPolicy): Promise<RateLimitDecision>;
}

/** Runs after the auth guard: buckets are keyed by API key id, user id or admin user id. */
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
    const bucket =
      this.reflector.getAllAndOverride<RateLimitBucketName>(RATE_LIMIT_BUCKET_METADATA, [
        context.getHandler(),
        context.getClass(),
      ]) ?? 'session';

    // `admin:` keeps the admin budget disjoint from the console playground bucket for the same user.
    const key =
      bucket === 'admin'
        ? request.user
          ? `admin:${request.user.id}`
          : undefined
        : (request.apiKeyId ?? (request.user ? `session:${request.user.id}` : undefined));
    if (!key) return true; // fail open if guard order changes; the auth guard owns auth

    const cost =
      this.reflector.getAllAndOverride<number>(RATE_LIMIT_METADATA, [
        context.getHandler(),
        context.getClass(),
      ]) ?? 1;

    // Limits are admin-editable; read them per request (SettingsService caches briefly).
    const settings = await this.settings.get();
    const policy: RateLimitPolicy =
      bucket === 'admin'
        ? { burst: settings.rateLimitAdminBurst, perMinute: settings.rateLimitAdminPerMinute }
        : { burst: settings.rateLimitBurst, perMinute: settings.rateLimitPerMinute };

    const decision = await this.limiter.consume(key, cost, policy);
    const response = context.switchToHttp().getResponse<HeaderWriter>();
    setRateLimitHeaders(response, policy, decision);

    if (!decision.allowed) {
      const retryAfterSec = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
      response.setHeader('retry-after', String(retryAfterSec));
      throw new GatewayError('rate_limit_exceeded', 'Rate limit exceeded', {
        retryAfterSeconds: retryAfterSec,
      });
    }
    return true;
  }
}
