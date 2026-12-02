import { Controller, Get, Inject, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { microToUsd } from '@gateway/contracts';
import type { LedgerPort } from '@gateway/ledger';
import { ApiKeyGuard, RequireScopes, type ApiKeyContext } from '../keys/api-key.guard';
import { LEDGER } from '../tokens';

@ApiTags('credits')
@ApiBearerAuth()
@UseGuards(ApiKeyGuard)
@Controller('v1/credits')
export class CreditsController {
  constructor(@Inject(LEDGER) private readonly ledger: LedgerPort) {}

  @Get('balance')
  @RequireScopes('models')
  @ApiOperation({ summary: 'Prepaid credit balance for the API key owner' })
  async balance(@Req() request: ApiKeyContext) {
    const balance = await this.ledger.balance(request.userId);
    return {
      availableMicro: balance.availableMicro.toString(),
      reservedMicro: balance.reservedMicro.toString(),
      availableUsd: microToUsd(balance.availableMicro),
    };
  }
}
