import { Body, Controller, Headers, Inject, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { GatewayError } from '@gateway/contracts';
import { SessionGuard, type SessionContext } from '../auth/session.guard';
import { ChatCompletionDto } from '../gateway/chat.dto';
import type { GatewayService } from '../gateway/gateway.service';
import { RateLimitGuard } from '../ratelimit/rate-limit.guard';
import { GATEWAY_SERVICE } from '../tokens';

/**
 * Session-authenticated chat for the console playground. Same money path as /v1: the ledger is
 * debited from the signed-in user's balance, so no API key has to leave the server.
 */
@ApiTags('console')
@ApiBearerAuth()
@UseGuards(SessionGuard, RateLimitGuard)
@Controller('console/chat')
export class ConsoleChatController {
  constructor(@Inject(GATEWAY_SERVICE) private readonly gateway: GatewayService) {}

  @Post('completions')
  @ApiOperation({ summary: 'Playground chat completion billed to the signed-in user' })
  async create(
    @Req() request: SessionContext,
    @Body() body: ChatCompletionDto,
    @Headers('x-request-id') requestIdHeader?: string,
  ) {
    if (body.stream) {
      throw new GatewayError('invalid_request', 'Playground streaming is not supported yet');
    }
    const requestId = requestIdHeader?.trim() || `req_${randomUUID()}`;
    const { completion, chargedMicro } = await this.gateway.complete({
      userId: request.user.id,
      apiKeyId: 'console',
      requestId,
      request: body as never,
    });

    return {
      id: completion.id,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: body.model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: completion.content },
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
