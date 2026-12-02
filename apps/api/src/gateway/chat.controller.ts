import { Body, Controller, Headers, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { GatewayError, type NormalizedChunk } from '@gateway/contracts';
import type { Response } from 'express';
import { toErrorResponse } from '../common/error-mapper';
import { ApiKeyGuard, RequireScopes, type ApiKeyContext } from '../keys/api-key.guard';
import { RateLimitCost, RateLimitGuard } from '../ratelimit/rate-limit.guard';
import { GATEWAY_SERVICE } from '../tokens';
import { ChatCompletionDto } from './chat.dto';
import type { GatewayService } from './gateway.service';

@ApiTags('chat')
@ApiBearerAuth()
@UseGuards(ApiKeyGuard, RateLimitGuard)
@RequireScopes('chat')
@Controller('v1/chat')
export class ChatController {
  constructor(@Inject(GATEWAY_SERVICE) private readonly gateway: GatewayService) {}

  @Post('completions')
  @RateLimitCost(1)
  @ApiOperation({ summary: 'Create a chat completion (stream=false JSON, stream=true SSE)' })
  async create(
    @Req() request: ApiKeyContext,
    @Body() body: ChatCompletionDto,
    @Res() response: Response,
    @Headers('x-request-id') requestIdHeader?: string,
  ): Promise<void> {
    const requestId = requestIdHeader?.trim() || `req_${randomUUID()}`;
    const input = {
      userId: request.userId,
      apiKeyId: request.apiKeyId,
      requestId,
      request: body as never,
    };

    if (!body.stream) {
      const { completion, chargedMicro } = await this.gateway.complete(input);
      response.status(200).json({
        id: completion.id,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: completion.model,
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
      });
      return;
    }

    await this.streamCompletion(input, requestId, response);
  }

  private async streamCompletion(
    input: Parameters<GatewayService['stream']>[0],
    requestId: string,
    response: Response,
  ): Promise<void> {
    const controller = new AbortController();
    response.on('close', () => {
      if (!response.writableEnded) controller.abort();
    });

    response.setHeader('content-type', 'text/event-stream; charset=utf-8');
    response.setHeader('cache-control', 'no-cache, no-transform');
    response.setHeader('connection', 'keep-alive');
    response.setHeader('x-accel-buffering', 'no');
    response.setHeader('x-request-id', requestId);
    // Do NOT flush here: the head is sent with the first write. That keeps the status
    // changeable, so a failure before the first token can still be a JSON 502/503.
    let wroteAny = false;

    const created = Math.floor(Date.now() / 1000);
    const write = (payload: unknown) => {
      wroteAny = true;
      if (!response.writableEnded) response.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      await this.gateway.stream({ ...input, signal: controller.signal }, (chunk: NormalizedChunk) =>
        write({
          id: `cmpl_${requestId}`,
          object: 'chat.completion.chunk',
          created,
          model: input.request.model,
          choices: [
            {
              index: 0,
              delta: chunk.delta ? { content: chunk.delta } : {},
              finish_reason: chunk.done ? (chunk.finishReason ?? 'stop') : null,
            },
          ],
        }),
      );
      if (!response.writableEnded) response.write('data: [DONE]\n\n');
      response.end();
    } catch (error) {
      const mapped = toErrorResponse(error);
      if (wroteAny || response.headersSent) {
        write(mapped.body);
        response.end();
      } else {
        // Nothing reached the client yet: undo the SSE content type and answer with JSON.
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.status(mapped.status).json(mapped.body);
      }
    }
  }
}
