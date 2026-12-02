import { Module } from '@nestjs/common';
import { loadEnv } from '@gateway/config';
import { GatewayService } from './gateway/gateway.service';
import { ChatController } from './gateway/chat.controller';
import { CreditsController } from './credits/credits.controller';
import { ConsoleUsageController } from './console/usage.controller';
import { DbModule } from './db.module';
import { HealthController } from './health.controller';
import { KeysController } from './keys/keys.controller';
import { ModelsController } from './models.controller';
import { ProvidersModule } from './providers.module';
import { APP_ENV, DB_CLIENT, GATEWAY_SERVICE, LEDGER, PROVIDER_REGISTRY } from './tokens';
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
  ],
  providers: [
    { provide: APP_ENV, useFactory: () => loadEnv() },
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
        ),
      inject: [LEDGER, PROVIDER_REGISTRY, DB_CLIENT],
    },
  ],
})
export class AppModule {}
