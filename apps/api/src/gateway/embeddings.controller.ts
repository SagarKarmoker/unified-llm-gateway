import { Body, Controller, Headers, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { ApiKeyGuard, type ApiKeyContext } from '../keys/api-key.guard';
import { RateLimitCost, RateLimitGuard } from '../ratelimit/rate-limit.guard';
import { GATEWAY_SERVICE } from '../tokens';
import { EmbeddingsDto } from './embeddings.dto';
import type { GatewayService } from './gateway.service';

/**
 * OpenAI-compatible `/v1/embeddings`. Same guards as chat: bearer API key + per-key token bucket.
 * No scope is required — any valid key may embed.
 */
@ApiTags('embeddings')
@ApiBearerAuth()
@UseGuards(ApiKeyGuard, RateLimitGuard)
@Controller('v1/embeddings')
export class EmbeddingsController {
  constructor(@Inject(GATEWAY_SERVICE) private readonly gateway: GatewayService) {}

  @Post()
  @RateLimitCost(1)
  @ApiOperation({ summary: 'Create embeddings (billed per prompt token)' })
  async create(
    @Req() request: ApiKeyContext,
    @Body() body: EmbeddingsDto,
    @Res() response: Response,
    @Headers('x-request-id') requestIdHeader?: string,
  ): Promise<void> {
    const requestId = requestIdHeader?.trim() || `req_${randomUUID()}`;
    const input = Array.isArray(body.input) ? body.input : [body.input];

    const { embedding, chargedMicro } = await this.gateway.embed({
      userId: request.userId,
      apiKeyId: request.apiKeyId,
      requestId,
      request: { model: body.model, input },
    });

    response.status(200).json({
      object: 'list',
      data: embedding.embeddings.map((vector, index) => ({
        object: 'embedding',
        index,
        embedding: vector,
      })),
      model: body.model,
      usage: {
        prompt_tokens: embedding.usage.promptTokens,
        // Nothing is generated, so the total is the prompt side only.
        total_tokens: embedding.usage.promptTokens,
      },
      gateway: { request_id: requestId, charged_micro: chargedMicro.toString() },
    });
  }
}
