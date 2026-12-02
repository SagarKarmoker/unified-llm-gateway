import { Module } from '@nestjs/common';
import { MockProvider, ProviderRegistry } from '@gateway/providers';
import { PROVIDER_REGISTRY } from './tokens';

/**
 * Provider wiring for the skeleton. Live providers are registered from admin
 * configuration in M2; the registry contract does not change.
 */
@Module({
  providers: [
    {
      provide: PROVIDER_REGISTRY,
      useFactory: () => new ProviderRegistry().register(new MockProvider()),
    },
  ],
  exports: [PROVIDER_REGISTRY],
})
export class ProvidersModule {}
