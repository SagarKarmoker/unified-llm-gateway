import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Env } from '@gateway/config';
import { APP_ENV, PAYMENT_PROVIDER } from './tokens';
import type { PaymentProviderPort } from '@gateway/payments';

@ApiTags('ops')
@Controller()
export class HealthController {
  constructor(
    @Inject(APP_ENV) private readonly env: Env,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProviderPort,
  ) {}

  @Get('healthz')
  @ApiOperation({ summary: 'Liveness probe' })
  health(): { status: 'ok'; uptimeSeconds: number } {
    return { status: 'ok', uptimeSeconds: Math.round(process.uptime()) };
  }

  @Get('readyz')
  @ApiOperation({ summary: 'Readiness probe: required dependencies are configured' })
  ready(): { status: 'ready' | 'degraded'; checks: Record<string, boolean | string> } {
    const checks = {
      databaseConfigured: this.env.DATABASE_URL.length > 0,
      redisConfigured: this.env.REDIS_URL.length > 0,
      paymentsConfigured: Boolean(this.env.NOWPAYMENTS_API_KEY && this.env.NOWPAYMENTS_IPN_SECRET),
      paymentsEnvironment: this.payments.environment ?? 'mock',
      livePaymentsAllowed: this.env.ALLOW_LIVE_PAYMENTS,
    };
    const ready = checks.databaseConfigured && checks.redisConfigured;
    return { status: ready ? 'ready' : 'degraded', checks };
  }
}
