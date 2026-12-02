import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Env } from '@gateway/config';
import { APP_ENV, DB_CLIENT, PAYMENT_PROVIDER, PROVIDER_REGISTRY, REDIS_CLIENT } from './tokens';
import type { SqlClient } from '@gateway/ledger';
import type { ProviderRegistryHolder } from './providers/catalog-loader';
import type { PaymentProviderPort } from '@gateway/payments';

@ApiTags('ops')
@Controller()
export class HealthController {
  constructor(
    @Inject(APP_ENV) private readonly env: Env,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProviderPort,
    @Inject(DB_CLIENT) private readonly db?: { pool: SqlClient },
    @Inject(PROVIDER_REGISTRY) private readonly registry?: ProviderRegistryHolder,
    @Inject(REDIS_CLIENT) private readonly redis?: { ping(): Promise<boolean> },
  ) {}

  @Get('healthz')
  @ApiOperation({ summary: 'Liveness probe' })
  health(): { status: 'ok'; uptimeSeconds: number } {
    return { status: 'ok', uptimeSeconds: Math.round(process.uptime()) };
  }

  @Get('readyz')
  @ApiOperation({ summary: 'Readiness probe: database reachable and dependencies configured' })
  async ready(): Promise<{ status: 'ready' | 'degraded'; checks: Record<string, boolean | string | number> }> {
    const databaseConfigured = this.env.DATABASE_URL.length > 0;
    const checks = {
      databaseConfigured,
      // Config alone is not readiness: a wedged Postgres must fail the probe.
      databaseReachable: databaseConfigured ? await this.pingDatabase() : false,
      redisConfigured: this.env.REDIS_URL.length > 0,
      redisReachable: this.env.REDIS_URL.length > 0 ? await this.pingRedis() : false,
      paymentsConfigured: Boolean(this.env.NOWPAYMENTS_API_KEY && this.env.NOWPAYMENTS_IPN_SECRET),
      paymentsEnvironment: this.payments.environment ?? 'mock',
      livePaymentsAllowed: this.env.ALLOW_LIVE_PAYMENTS,
      providers: this.registry?.list().length ?? 0,
    };
    const ready =
      checks.databaseConfigured &&
      checks.databaseReachable &&
      checks.redisConfigured &&
      checks.redisReachable;
    return { status: ready ? 'ready' : 'degraded', checks };
  }

  private async pingRedis(): Promise<boolean> {
    if (!this.redis) return true; // unit construction without a client: config-only check
    return this.redis.ping();
  }

  private async pingDatabase(): Promise<boolean> {
    if (!this.db) return true; // unit construction without a pool: config-only check
    try {
      await Promise.race([
        this.db.pool.query('SELECT 1'),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1_000).unref()),
      ]);
      return true;
    } catch {
      return false;
    }
  }
}
