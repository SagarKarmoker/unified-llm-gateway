import { Module } from '@nestjs/common';
import { loadEnv } from '@gateway/config';
import { HealthController } from './health.controller';
import { ModelsController } from './models.controller';
import { ProvidersModule } from './providers.module';
import { APP_ENV } from './tokens';

@Module({
  imports: [ProvidersModule],
  controllers: [HealthController, ModelsController],
  providers: [{ provide: APP_ENV, useFactory: () => loadEnv() }],
})
export class AppModule {}
