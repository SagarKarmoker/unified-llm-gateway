import { CanActivate, ExecutionContext, Inject, Injectable, Optional, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApiKeyService } from '@gateway/auth';
import { GatewayError } from '@gateway/contracts';
import type { Request } from 'express';
import { API_KEYS, DB_CLIENT } from '../tokens';

export const SCOPES_METADATA = 'required_scopes';
export const RequireScopes = (...scopes: string[]) => SetMetadata(SCOPES_METADATA, scopes);

export interface ApiKeyContext {
  apiKeyId: string;
  userId: string;
  scopes: string[];
}

/** Minimal SQL surface needed to stamp `api_keys.last_used_at`. */
/** Optional clock override for tests; not provided by the app module on purpose. */
export const API_KEY_CLOCK = Symbol('API_KEY_GUARD_CLOCK');

export interface LastUsedWriter {
  query(text: string, values?: unknown[]): Promise<unknown>;
}

/**
 * A cache hit skips `ApiKeyService.verify`'s write, so a busy key can look idle. The guard stamps
 * it at most once per window instead: TD-37.
 */
export const LAST_USED_WINDOW_MS = 60_000;

/** Bearer API-key auth for the public /v1 surface. */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  /** apiKeyId → timestamp of the last fire-and-forget `last_used_at` write (this guard instance). */
  private readonly touchedAt = new Map<string, number>();

  constructor(
    @Inject(API_KEYS) private readonly keys: ApiKeyService,
    @Inject(Reflector) private readonly reflector: Reflector,
    @Optional() @Inject(DB_CLIENT) private readonly db?: LastUsedWriter,
    // Optional token so Nest does not try to resolve a bare function; tests pass a clock directly.
    @Optional() @Inject(API_KEY_CLOCK) now?: () => number,
  ) {
    this.now = now ?? Date.now;
  }

  private readonly now: () => number;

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
    this.touchLastUsed(key.id);
    return true;
  }

  /**
   * TD-37: `last_used_at` used to be written only by `ApiKeyService.verify`, i.e. only on a cache
   * miss, so a continuously used key showed a timestamp up to 60 s stale. The cache window is the
   * same 60 s, so one write per key per window keeps the column fresh without adding a database
   * round trip per request:
   *  - fire-and-forget: the promise is never awaited and every error is swallowed, so a slow or
   *    failing `UPDATE` cannot add latency or fail an authenticated request;
   *  - throttled in memory by key id, so a burst on one key costs one `UPDATE` per window. Nest
   *    keeps one guard instance per controller, so a hot key costs a handful of stamps per window
   *    rather than one per request.
   * The first request for a key may also be a cache miss, where `ApiKeyService.verify` stamps the
   * row itself; one duplicate write per window is cheaper than duplicating its cache state here.
   */
  private touchLastUsed(apiKeyId: string): void {
    if (!this.db) return;
    const now = this.now();
    const last = this.touchedAt.get(apiKeyId);
    if (last !== undefined && now - last < LAST_USED_WINDOW_MS) return;

    // Bounded memory on a hot key space: dropping the map only means an extra write later.
    if (this.touchedAt.size >= 10_000) this.touchedAt.clear();
    this.touchedAt.set(apiKeyId, now);

    try {
      void this.db
        .query(`UPDATE api_keys SET last_used_at = now() WHERE id = $1`, [apiKeyId])
        .catch(() => undefined);
    } catch {
      // Telemetry only: never let the stamp affect the request.
    }
  }
}
