import { Module } from '@nestjs/common';
import { loadEnv } from '@gateway/config';
import { RedisTokenBucket } from '@gateway/ratelimit';
import { CircuitBreaker as ProviderCircuitBreaker } from '@gateway/providers';
import Redis from 'ioredis';
import { GatewayService } from './gateway/gateway.service';
import { RateLimitGuard } from './ratelimit/rate-limit.guard';
import { ChatController } from './gateway/chat.controller';
import { CreditsController } from './credits/credits.controller';
import { ConsoleUsageController } from './console/usage.controller';
import { DbModule } from './db.module';
import { HealthController } from './health.controller';
import { KeysController } from './keys/keys.controller';
import { ModelsController } from './models.controller';
import { MetricsController } from './observability/metrics.controller';
import { AdminController } from './admin/admin.controller';
import { MockPaymentProvider, NowPaymentsProvider } from '@gateway/payments';
import { PaymentService } from './payments/payments.service';
import { ReconciliationService } from './admin/reconciliation.service';
import { ProviderReconciliationService } from './payments/provider-reconciliation.service';
import { PricingService } from './admin/pricing.service';
import { SettingsService } from './admin/settings.service';
import { PaymentsController } from './payments/payments.controller';
import { AdminService } from './admin/admin.service';
import { HoldReaper } from './holds/hold-reaper';
import { ProvidersModule } from './providers.module';
import {
  APP_ENV,
  DB_CLIENT,
  GATEWAY_SERVICE,
  LEDGER,
  PAYMENT_PROVIDER,
  PAYMENT_SERVICE,
  PROVIDER_REGISTRY,
  RATE_LIMITER,
} from './tokens';
import { loadEnv as readEnv } from '@gateway/config';
import type { ProviderRegistry } from '@gateway/providers';
import type { LedgerPort } from '@gateway/ledger';

@Module({
  imports: [ProvidersModule, DbModule],
  controllers: [
    HealthController,
    ModelsController,
    KeysController,
    ConsoleUsageController,
    CreditsController,
    ChatController,
    MetricsController,
    AdminController,
    PaymentsController,
  ],
  providers: [
    { provide: APP_ENV, useFactory: () => loadEnv() },
    {
      provide: RATE_LIMITER,
      useFactory: () => {
        const env = readEnv();
        return new RedisTokenBucket(
          new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: true }),
          (error: unknown) => console.error('rate_limit_redis_error', error),
        );
      },
    },
    RateLimitGuard,
    {
      provide: SettingsService,
      useFactory: (client: { pool: unknown }) => new SettingsService(client as never),
      inject: [DB_CLIENT],
    },
    {
      provide: PricingService,
      useFactory: (client: { pool: unknown }, settings: SettingsService) =>
        new PricingService(client as never, settings),
      inject: [DB_CLIENT, SettingsService],
    },
    {
      provide: PAYMENT_PROVIDER,
      useFactory: () => {
        const env = readEnv();
        if (env.PAYMENTS_PROVIDER === 'mock') {
          return new MockPaymentProvider(env.MOCK_IPN_SECRET);
        }
        if (env.PAYMENTS_PROVIDER === 'nowpayments' && !(env.NOWPAYMENTS_API_KEY && env.NOWPAYMENTS_IPN_SECRET)) {
          throw new Error('PAYMENTS_PROVIDER=nowpayments requires NOWPAYMENTS_API_KEY and NOWPAYMENTS_IPN_SECRET');
        }
        if (env.NOWPAYMENTS_API_KEY && env.NOWPAYMENTS_IPN_SECRET) {
          return new NowPaymentsProvider({
            apiKey: env.NOWPAYMENTS_API_KEY,
            ipnSecret: env.NOWPAYMENTS_IPN_SECRET,
            apiBase: env.NOWPAYMENTS_API_BASE,
          });
        }
        return new MockPaymentProvider(env.MOCK_IPN_SECRET);
      },
    },
    {
      provide: PAYMENT_SERVICE,
      useFactory: (
        client: { pool: unknown },
        ledger: LedgerPort,
        provider: never,
        settings: SettingsService,
      ) => new PaymentService(client as never, ledger, provider, settings, readEnv().ALLOW_LIVE_PAYMENTS),
      inject: [DB_CLIENT, LEDGER, PAYMENT_PROVIDER, SettingsService],
    },
    {
      provide: ProviderReconciliationService,
      useFactory: (client: { pool: unknown }, provider: never) =>
        new ProviderReconciliationService(client as never, provider),
      inject: [DB_CLIENT, PAYMENT_PROVIDER],
    },
    {
      provide: ReconciliationService,
      useFactory: (client: { pool: unknown }) => new ReconciliationService(client as never),
      inject: [DB_CLIENT],
    },
    {
      provide: HoldReaper,
      useFactory: (client: { pool: unknown }, ledger: LedgerPort) => new HoldReaper(client as never, ledger),
      inject: [DB_CLIENT, LEDGER],
    },
    {
      provide: AdminService,
      useFactory: (client: { pool: unknown }, ledger: LedgerPort) => new AdminService(client as never, ledger),
      inject: [DB_CLIENT, LEDGER],
    },
    {
      provide: GATEWAY_SERVICE,
      useFactory: (
        ledger: LedgerPort,
        registry: ProviderRegistry,
        client: { pool: unknown },
        pricing: PricingService,
      ) =>
        new GatewayService(
          ledger,
          registry,
          client as never,
          readEnv().GATEWAY_MARGIN_BPS,
          readEnv().GATEWAY_REQUEST_TIMEOUT_MS,
          new ProviderCircuitBreaker({
            failureThreshold: readEnv().PROVIDER_FAILURE_THRESHOLD,
            cooldownMs: readEnv().PROVIDER_COOLDOWN_MS,
          }),
          pricing,
        ),
      inject: [LEDGER, PROVIDER_REGISTRY, DB_CLIENT, PricingService],
    },
  ],
})
export class AppModule {}
