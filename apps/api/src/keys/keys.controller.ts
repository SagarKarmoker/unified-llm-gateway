import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiKeyService } from '@gateway/auth';
import { GatewayError } from '@gateway/contracts';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { SessionGuard, type SessionContext } from '../auth/session.guard';
import { API_KEYS, LEDGER } from '../tokens';
import type { LedgerPort } from '@gateway/ledger';
import { microToUsd } from '@gateway/contracts';

class CreateKeyDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  name!: string;
}

@ApiTags('console')
@ApiCookieAuth('cookie')
@UseGuards(SessionGuard)
@Controller('console')
export class KeysController {
  constructor(
    @Inject(API_KEYS) private readonly keys: ApiKeyService,
    @Inject(LEDGER) private readonly ledger: LedgerPort,
  ) {}

  @Get('me')
  @ApiOperation({ summary: 'Current session, role and credit balance' })
  async me(@Req() request: SessionContext) {
    const balance = await this.ledger.balance(request.user.id);
    return {
      user: {
        id: request.user.id,
        name: request.user.name,
        email: request.user.email,
        role: request.user.role ?? 'user',
      },
      balance: {
        availableMicro: balance.availableMicro.toString(),
        reservedMicro: balance.reservedMicro.toString(),
        availableUsd: microToUsd(balance.availableMicro),
      },
    };
  }

  @Get('keys')
  @ApiOperation({ summary: 'List API keys (prefix only, never the secret)' })
  async list(@Req() request: SessionContext) {
    const keys = await this.keys.list(request.user.id);
    return {
      data: keys.map((key) => ({
        id: key.id,
        name: key.name,
        prefix: key.prefix,
        scopes: key.scopes,
        createdAt: key.createdAt,
        lastUsedAt: key.lastUsedAt,
        revokedAt: key.revokedAt,
      })),
    };
  }

  @Post('keys')
  @ApiOperation({ summary: 'Create an API key; the secret is returned exactly once' })
  async create(@Req() request: SessionContext, @Body() body: CreateKeyDto) {
    return this.keys.issue({ userId: request.user.id, name: body.name });
  }

  @Delete('keys/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke an API key' })
  async revoke(@Req() request: SessionContext, @Param('id') id: string): Promise<void> {
    const revoked = await this.keys.revoke(request.user.id, id);
    if (!revoked) throw new GatewayError('invalid_request', 'Key not found or already revoked');
  }
}
