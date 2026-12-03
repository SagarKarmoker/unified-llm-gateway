import { Module } from '@nestjs/common';
import { loadEnv } from '@gateway/config';
import { RedisTokenBucket } from '@gateway/ratelimit';
import { CircuitBreaker as ProviderCircuitBreaker } from '@gateway/providers';
import { GatewayService } from './gateway/gateway.service';
import { RateLimitGuard } from './ratelimit/rate-limit.guard';
import { ChatController } from './gateway/chat.controller';
import { EmbeddingsController } from './gateway/embeddings.controller';
import { CreditsController } from './credits/credits.controller';
import { ConsoleInvoicesController } from './console/invoices.controller';
import { ConsoleUsageController } from './console/usage.controller';
import { DbModule } from './db.module';
import { HealthController } from './health.controller';
import { KeysController } from './keys/keys.controller';
import { ModelsController } from './models.controller';
import { MetricsController } from './observability/metrics.controller';
import { PublicModelsController } from './public/public-models.controller';
import { ConsoleChatController } from './console/chat.controller';
import { AdminController } from './admin/admin.controller';
import { createPaymentProvider } from '@gateway/payments';
import { PaymentService } from './payments/payments.service';


import { PricingService } from './admin/pricing.service';
import { SettingsService } from './admin/settings.service';
import { PaymentsController } from './payments/payments.controller';
import { AdminService } from './admin/admin.service';
import { HoldReaper, ProviderReconciliationService, ReconciliationService } from '@gateway/ops';
import { ProviderCatalogLoader, ProviderRegistryHolder } from './providers/catalog-loader';
import {
  API_KEYS,
  APP_ENV,
  DB_CLIENT,
  GATEWAY_SERVICE,
  LEDGER,
  PAYMENT_PROVIDER,
  PAYMENT_SERVICE,
  PROVIDER_REGISTRY,
  RATE_LIMITER,
  REDIS_CLIENT,
} from './tokens';
import { loadEnv as readEnv } from '@gateway/config';
import type { LedgerPort } from '@gateway/ledger';

@Module({
  imports: [DbModule],
  controllers: [
    HealthController,
    ModelsController,
    KeysController,
    ConsoleUsageController,
    ConsoleInvoicesController,
    CreditsController,
    ChatController,
    EmbeddingsController,
    MetricsController,
    PublicModelsController,
    ConsoleChatController,
    AdminController,
    PaymentsController,
  ],
  providers: [
    { provide: APP_ENV, useFactory: () => loadEnv() },
    {
      provide: PROVIDER_REGISTRY,
      useFactory: async (client: { pool: unknown }) => {
        const holder = new ProviderRegistryHolder(
          new ProviderCatalogLoader(client as never, () => process.env, (message, fields) =>
            console.warn(message, fields),
          ),
        );
        await holder.reload();
        return holder;
      },
      inject: [DB_CLIENT],
    },
    {
      provide: RATE_LIMITER,
      useFactory: (redis: { client: unknown }) =>
        new RedisTokenBucket(redis.client as never, (error: unknown) =>
          console.error('rate_limit_redis_error', error),
        ),
      inject: [REDIS_CLIENT],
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
        return createPaymentProvider({
          provider: env.PAYMENTS_PROVIDER,
          apiKey: env.NOWPAYMENTS_API_KEY,
          ipnSecret: env.NOWPAYMENTS_IPN_SECRET,
          apiBase: env.NOWPAYMENTS_API_BASE,
          mockSecret: env.MOCK_IPN_SECRET,
        });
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
      useFactory: (
        client: { pool: unknown },
        ledger: LedgerPort,
        keys: { invalidateUser(userId: string): void },
      ) => new AdminService(client as never, ledger, keys),
      inject: [DB_CLIENT, LEDGER, API_KEYS],
    },
    {
      provide: GATEWAY_SERVICE,
      useFactory: (
        ledger: LedgerPort,
        registry: ProviderRegistryHolder,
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
