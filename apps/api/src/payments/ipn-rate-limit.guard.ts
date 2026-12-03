import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Env } from '@gateway/config';
import { GatewayError } from '@gateway/contracts';
import type { RateLimitDecision, RateLimitPolicy } from '@gateway/ratelimit';
import type { Request } from 'express';
import { SettingsService } from '../admin/settings.service';
import { clientIpKey } from '../ratelimit/ip-rate-limit.middleware';
import { setRateLimitHeaders, type HeaderWriter } from '../ratelimit/rate-limit-headers';
import { APP_ENV, RATE_LIMITER } from '../tokens';

/** Same port the key/IP limiters use; the Redis implementation fails open on its own. */
export interface IpnRateLimiterPort {
  consume(key: string, cost: number, policy: RateLimitPolicy): Promise<RateLimitDecision>;
}

/** One callback costs one token; the IPN body is small and the policy is deliberately tight. */
const COST_PER_CALLBACK = 1;

/**
 * Per-client-IP throttle for the public NowPayments IPN endpoint (TD-25).
 *
 * Runs *before* signature verification so an unauthenticated flood costs one Redis call, and
 * stays unauthenticated: the HMAC check is still the only authentication. Order inside the guard
 * is "read policy, consume, then emit headers", and any limiter/settings failure fails open —
 * a Redis outage must never drop a money callback.
 */
@Injectable()
export class IpnRateLimitGuard implements CanActivate {
  constructor(
    @Inject(RATE_LIMITER) private readonly limiter: IpnRateLimiterPort,
    @Inject(SettingsService) private readonly settings: Pick<SettingsService, 'get'>,
    @Inject(APP_ENV) private readonly env: Pick<Env, 'TRUST_PROXY_HEADERS'>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<HeaderWriter>();

    const attempt = await (async () => {
      try {
        const settings = await this.settings.get();
        const policy: RateLimitPolicy = {
          burst: settings.rateLimitIpnBurst,
          perMinute: settings.rateLimitIpnPerMinute,
        };
        // Own namespace: the pre-auth global IP bucket must not drain the IPN budget (or vice versa).
        const key = clientIpKey(request, this.env.TRUST_PROXY_HEADERS).replace(/^ip:/, 'ipn:');
        return { policy, decision: await this.limiter.consume(key, COST_PER_CALLBACK, policy) };
      } catch (error) {
        console.error(
          'ipn_rate_limit_failed_open',
          error instanceof Error ? error.message : 'unknown error',
        );
        return null;
      }
    })();
    if (!attempt) return true;

    setRateLimitHeaders(response, attempt.policy, attempt.decision);
    if (attempt.decision.allowed) return true;

    const retryAfterSeconds = Math.max(1, Math.ceil(attempt.decision.retryAfterMs / 1000));
    response.setHeader('retry-after', String(retryAfterSeconds));
    throw new GatewayError('rate_limit_exceeded', 'Too many IPN callbacks from this address', {
      retryAfterSeconds,
    });
  }
}
