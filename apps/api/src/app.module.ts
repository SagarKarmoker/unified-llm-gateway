import { Module } from '@nestjs/common';
import { loadEnv } from '@gateway/config';
import { CreditsController } from './credits/credits.controller';
import { ConsoleUsageController } from './console/usage.controller';
import { DbModule } from './db.module';
import { HealthController } from './health.controller';
import { KeysController } from './keys/keys.controller';
import { ModelsController } from './models.controller';
import { ProvidersModule } from './providers.module';
import { APP_ENV } from './tokens';

@Module({
  imports: [ProvidersModule, DbModule],
  controllers: [
    HealthController,
    ModelsController,
    KeysController,
    ConsoleUsageController,
    CreditsController,
  ],
  providers: [{ provide: APP_ENV, useFactory: () => loadEnv() }],
})
export class AppModule {}
