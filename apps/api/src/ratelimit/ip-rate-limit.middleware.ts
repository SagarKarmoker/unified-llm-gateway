import { GatewayError } from '@gateway/contracts';
import type { RateLimitDecision, RateLimitPolicy } from '@gateway/ratelimit';
import type { NextFunction, Request, Response } from 'express';
import { setRateLimitHeaders } from './rate-limit-headers';

/**
 * Application-level (pre-auth) per-IP rate limiting.
 *
 * Express middleware rather than a Nest guard on purpose: it must run before the
 * body parser and before auth so unauthenticated floods are rejected cheaply
 * (`main.ts` mounts it with `app.use`). It therefore has no DI, which also makes
 * it unit testable without a Nest TestingModule (esbuild/SWC cannot emit the
 * `design:paramtypes` metadata Nest needs outside the SWC register hook).
 */

/** Same port `RateLimitGuard` uses; the Redis implementation fails open on its own. */
export interface IpRateLimiter {
  consume(key: string, cost: number, policy: RateLimitPolicy): Promise<RateLimitDecision>;
}

/** Per-IP policy shape, named to match the admin-editable key/value settings. */
export interface IpRateLimitPolicy {
  readonly rateLimitIpBurst: number;
  readonly rateLimitIpPerMinute: number;
}

/**
 * Read per request so an env/settings change applies without a restart and
 * without caching a stale limit inside the middleware.
 */
export type IpRateLimitPolicySource = () => Promise<IpRateLimitPolicy>;

export type IpRateLimitMiddleware = (
  request: Request,
  response: Response,
  next: NextFunction,
) => Promise<void>;

/** One request costs one token; heavier routes are weighted by `RateLimitCost` later. */
const COST_PER_REQUEST = 1;

function headerHop(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const first = raw?.split(',')[0]?.trim();
  return first ? first : undefined;
}

function address(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  // Node reports IPv4 peers on a dual-stack socket as ::ffff:a.b.c.d; keep one bucket per client.
  return trimmed.startsWith('::ffff:') ? trimmed.slice('::ffff:'.length) : trimmed;
}

/**
 * Bucket key precedence: Cloudflare's edge header, then the first proxy hop, then
 * the socket peer, then a single shared bucket so a missing address still throttles.
 */
export function clientIpKey(
  request: Pick<Request, 'headers' | 'socket'>,
  trustForwardedHeaders = true,
): string {
  // Forwarded headers are client-controlled unless a trusted proxy overwrites them; when the
  // deployment is not behind one, set TRUST_PROXY_HEADERS=false to bucket on the socket peer.
  const candidate = trustForwardedHeaders
    ? (headerHop(request.headers['cf-connecting-ip']) ??
      headerHop(request.headers['x-forwarded-for']) ??
      address(request.socket?.remoteAddress))
    : address(request.socket?.remoteAddress);
  return `ip:${candidate ?? 'unknown'}`;
}

/**
 * Consumes one token per request from the per-IP bucket.
 *
 * Allows: sets the `RateLimit-*` and `X-RateLimit-Burst-*` headers and calls `next()`.
 * Denies: 429 + `Retry-After` in the gateway error envelope, and does **not** call `next()`.
 * Availability: never throws — a limiter/policy failure fails open and logs.
 */
export interface IpRateLimitOptions {
  /**
   * Return true to bypass the limiter for this request. Used in development so local load tests
   * and the smoke script (all from loopback) measure the billed path instead of the IP bucket.
   * Production never bypasses.
   */
  readonly skip?: (request: Request) => boolean;
  /** Defaults to true. Set false when the API is directly exposed (TD-38). */
  readonly trustForwardedHeaders?: boolean;
}

export function isLoopback(address: string | undefined): boolean {
  const value = address?.trim();
  if (!value) return false;
  const normalised = value.startsWith('::ffff:') ? value.slice('::ffff:'.length) : value;
  return normalised === '::1' || normalised === '127.0.0.1' || normalised.startsWith('127.');
}

export function ipRateLimit(
  limiter: IpRateLimiter,
  policy: IpRateLimitPolicySource,
  options: IpRateLimitOptions = {},
): IpRateLimitMiddleware {
  return async (request, response, next) => {
    if (options.skip?.(request)) {
      next();
      return;
    }

    const attempt = await (async () => {
      try {
        const limits = await policy();
        const applied: RateLimitPolicy = {
          burst: limits.rateLimitIpBurst,
          perMinute: limits.rateLimitIpPerMinute,
        };
        const decision = await limiter.consume(
          clientIpKey(request, options.trustForwardedHeaders ?? true),
          COST_PER_REQUEST,
          applied,
        );
        return { policy: applied, decision };
      } catch (error) {
        // Fail open: a Redis or settings outage must not take the API down.
        console.error(
          'ip_rate_limit_failed_open',
          error instanceof Error ? error.message : 'unknown error',
        );
        return null;
      }
    })();
    if (!attempt) {
      next();
      return;
    }

    const { policy: appliedPolicy, decision } = attempt;
    setRateLimitHeaders(response, appliedPolicy, decision);

    if (decision.allowed) {
      next();
      return;
    }

    const retryAfterSeconds = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
    response.setHeader('retry-after', String(retryAfterSeconds));
    response
      .status(429)
      .json(
        new GatewayError('rate_limit_exceeded', 'Rate limit exceeded', { retryAfterSeconds }).toJSON(),
      );
  };
}
