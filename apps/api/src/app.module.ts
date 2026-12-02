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
import { ProvidersModule } from './providers.module';
import {
  APP_ENV,
  DB_CLIENT,
  GATEWAY_SERVICE,
  LEDGER,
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
  ],
  providers: [
    { provide: APP_ENV, useFactory: () => loadEnv() },
    {
      provide: RATE_LIMITER,
      useFactory: () => {
        const env = readEnv();
        return new RedisTokenBucket(
          new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: true }),
          { burst: env.RATE_LIMIT_BURST, perMinute: env.RATE_LIMIT_PER_MINUTE },
          (error) => console.error('rate_limit_redis_error', error),
        );
      },
    },
    RateLimitGuard,
    {
      provide: GATEWAY_SERVICE,
      useFactory: (
        ledger: LedgerPort,
        registry: ProviderRegistry,
        client: { pool: unknown },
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
        ),
      inject: [LEDGER, PROVIDER_REGISTRY, DB_CLIENT],
    },
  ],
})
export class AppModule {}
