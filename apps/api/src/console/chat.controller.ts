import { Body, Controller, Headers, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import type { NormalizedChunk } from '@gateway/contracts';
import type { Response } from 'express';
import { toErrorResponse } from '../common/error-mapper';
import { SessionGuard, type SessionContext } from '../auth/session.guard';
import { ChatCompletionDto } from '../gateway/chat.dto';
import type { GatewayService } from '../gateway/gateway.service';
import { RateLimitGuard } from '../ratelimit/rate-limit.guard';
import { GATEWAY_SERVICE } from '../tokens';

/**
 * Session-authenticated chat for the console playground. Same money path as /v1: the ledger is
 * debited from the signed-in user's balance, so no API key has to leave the server.
 *
 * `stream: true` answers with SSE in the OpenAI chunk shape; the last chunk carries `usage` and
 * `gateway.charged_micro`, then `[DONE]`. Aborting the request settles whatever was delivered.
 */
@ApiTags('console')
@ApiCookieAuth('cookie')
@UseGuards(SessionGuard, RateLimitGuard)
@Controller('console/chat')
export class ConsoleChatController {
  constructor(@Inject(GATEWAY_SERVICE) private readonly gateway: GatewayService) {}

  @Post('completions')
  @ApiOperation({ summary: 'Playground chat completion billed to the signed-in user' })
  async create(
    @Req() request: SessionContext,
    @Body() body: ChatCompletionDto,
    @Res() response: Response,
    @Headers('x-request-id') requestIdHeader?: string,
  ): Promise<void> {
    const requestId = requestIdHeader?.trim() || `req_${randomUUID()}`;
    const input = {
      userId: request.user.id,
      apiKeyId: 'console',
      requestId,
      request: body as never,
    };

    if (!body.stream) {
      const { completion, chargedMicro } = await this.gateway.complete(input);
      response.status(200).json({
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
    // The head is sent with the first write, so a failure before any token can still be JSON.
    let wroteAny = false;
    const created = Math.floor(Date.now() / 1000);
    const write = (payload: unknown) => {
      wroteAny = true;
      if (!response.writableEnded) response.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    const chunk = (body: Record<string, unknown>) => ({
      id: `cmpl_${requestId}`,
      object: 'chat.completion.chunk',
      created,
      model: input.request.model,
      ...body,
    });

    try {
      const result = await this.gateway.stream({ ...input, signal: controller.signal }, (part: NormalizedChunk) =>
        write(
          chunk({
            choices: [
              {
                index: 0,
                delta: part.delta ? { content: part.delta } : {},
                finish_reason: part.done ? (part.finishReason ?? 'stop') : null,
              },
            ],
          }),
        ),
      );

      write(
        chunk({
          choices: [{ index: 0, delta: {}, finish_reason: null }],
          usage: {
            prompt_tokens: result.completion.usage.promptTokens,
            completion_tokens: result.completion.usage.completionTokens,
            total_tokens:
              result.completion.usage.promptTokens + result.completion.usage.completionTokens,
          },
          gateway: {
            request_id: requestId,
            charged_micro: result.chargedMicro.toString(),
            aborted: result.aborted,
          },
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
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.status(mapped.status).json(mapped.body);
      }
    }
  }
}
