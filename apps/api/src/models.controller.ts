import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ProviderRegistry } from '@gateway/providers';
import { ApiKeyGuard, RequireScopes } from './keys/api-key.guard';
import { RateLimitGuard } from './ratelimit/rate-limit.guard';
import { PROVIDER_REGISTRY } from './tokens';

interface ModelCard {
  id: string;
  object: 'model';
  owned_by: string;
}

@ApiTags('models')
@ApiBearerAuth()
@UseGuards(ApiKeyGuard, RateLimitGuard)
@Controller('v1')
export class ModelsController {
  constructor(@Inject(PROVIDER_REGISTRY) private readonly registry: ProviderRegistry) {}

  @Get('models')
  @RequireScopes('models')
  @ApiOperation({ summary: 'List models available to the caller (OpenAI-compatible shape)' })
  @ApiOkResponse({ description: 'Model list' })
  list(): { object: 'list'; data: ModelCard[] } {
    const data = this.registry.list().flatMap((provider) =>
      provider.id === 'mock'
        ? [{ id: 'mock/echo', object: 'model' as const, owned_by: provider.id }]
        : [],
    );
    return { object: 'list', data };
  }
}
