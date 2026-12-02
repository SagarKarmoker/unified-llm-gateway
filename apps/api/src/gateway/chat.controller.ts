import { Body, Controller, Headers, Inject, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { GatewayError } from '@gateway/contracts';
import type { GatewayService } from './gateway.service';
import { ApiKeyGuard, RequireScopes, type ApiKeyContext } from '../keys/api-key.guard';
import { RateLimitCost, RateLimitGuard } from '../ratelimit/rate-limit.guard';
import { GATEWAY_SERVICE } from '../tokens';
import { ChatCompletionDto } from './chat.dto';

@ApiTags('chat')
@ApiBearerAuth()
@UseGuards(ApiKeyGuard, RateLimitGuard)
@RequireScopes('chat')
@Controller('v1/chat')
export class ChatController {
  constructor(@Inject(GATEWAY_SERVICE) private readonly gateway: GatewayService) {}

  @Post('completions')
  @RateLimitCost(1)
  @ApiOperation({ summary: 'Create a chat completion (non-streaming)' })
  async create(
    @Req() request: ApiKeyContext,
    @Body() body: ChatCompletionDto,
    @Headers('x-request-id') requestIdHeader?: string,
  ) {
    if (body.stream) {
      // Streaming is lane S2-B; fail loudly rather than returning a non-stream body.
      throw new GatewayError(
        'invalid_request',
        'stream=true is not supported yet; omit stream or set stream=false',
      );
    }

    const requestId = requestIdHeader?.trim() || `req_${randomUUID()}`;
    const { completion, chargedMicro } = await this.gateway.complete({
      userId: request.userId,
      apiKeyId: request.apiKeyId,
      requestId,
      request: body as never,
    });

    return {
      id: completion.id,
      object: 'chat.completion' as const,
      created: Math.floor(Date.now() / 1000),
      model: completion.model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant' as const, content: completion.content },
          finish_reason: completion.finishReason,
        },
      ],
      usage: {
        prompt_tokens: completion.usage.promptTokens,
        completion_tokens: completion.usage.completionTokens,
        total_tokens: completion.usage.promptTokens + completion.usage.completionTokens,
      },
      gateway: { request_id: requestId, charged_micro: chargedMicro.toString() },
    };
  }
}
