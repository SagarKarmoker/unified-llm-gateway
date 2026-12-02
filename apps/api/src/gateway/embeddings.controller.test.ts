import { describe, expect, it } from 'vitest';
import { GatewayError } from '@gateway/contracts';
import type { Response } from 'express';
import type { ApiKeyContext } from '../keys/api-key.guard';
import { EmbeddingsController } from './embeddings.controller';
import type { EmbeddingsDto } from './embeddings.dto';
import type { EmbedInput, EmbeddingResult, GatewayService } from './gateway.service';

/** Minimal Express `Response` double: records status and JSON body. */
class FakeResponse {
  statusCode: number | undefined;
  jsonBody: unknown;
  headersSent = false;

  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  json(body: unknown): this {
    this.jsonBody = body;
    this.headersSent = true;
    return this;
  }

  asResponse(): Response {
    return this as unknown as Response;
  }
}

const embeddingResult: EmbeddingResult = {
  embedding: {
    model: 'mock/embed',
    provider: 'mock',
    embeddings: [
      [0.1, 0.2, 0.3],
      [0.4, 0.5, 0.6],
    ],
    usage: { promptTokens: 7 },
  },
  chargedMicro: 42n,
  requestId: 'req_test_1',
  provider: 'mock',
};

/** Gateway double: records the input and lets a test reject with a GatewayError. */
class FakeGateway {
  readonly embedCalls: EmbedInput[] = [];
  result: EmbeddingResult = embeddingResult;
  error: unknown;

  async embed(input: EmbedInput): Promise<EmbeddingResult> {
    this.embedCalls.push(input);
    if (this.error) throw this.error;
    return this.result;
  }
}

const keyContext: ApiKeyContext = { apiKeyId: 'key_1', userId: 'user_1', scopes: [] };

function dto(overrides: Partial<Record<string, unknown>> = {}): EmbeddingsDto {
  return { model: 'mock/embed', input: 'hello', ...overrides } as unknown as EmbeddingsDto;
}

function setup(): { gateway: FakeGateway; response: FakeResponse; controller: EmbeddingsController } {
  const gateway = new FakeGateway();
  const response = new FakeResponse();
  return {
    gateway,
    response,
    controller: new EmbeddingsController(gateway as unknown as GatewayService),
  };
}

describe('EmbeddingsController', () => {
  it('returns the OpenAI-compatible list shape with gateway billing fields', async () => {
    const { response, controller } = setup();

    await controller.create(keyContext, dto({ input: ['a', 'b'] }), response.asResponse(), 'req_test_1');

    expect(response.statusCode).toBe(200);
    const payload = response.jsonBody as Record<string, any>;
    expect(payload).toMatchObject({
      object: 'list',
      model: 'mock/embed',
      data: [
        { object: 'embedding', index: 0, embedding: [0.1, 0.2, 0.3] },
        { object: 'embedding', index: 1, embedding: [0.4, 0.5, 0.6] },
      ],
      usage: { prompt_tokens: 7, total_tokens: 7 },
      gateway: { request_id: 'req_test_1', charged_micro: '42' },
    });
    expect(Object.keys(payload).sort()).toEqual(['data', 'gateway', 'model', 'object', 'usage']);
  });

  it('normalizes a single-string input to an array and forwards key context', async () => {
    const { gateway, response, controller } = setup();

    await controller.create(keyContext, dto(), response.asResponse(), 'req_single');

    expect(gateway.embedCalls).toHaveLength(1);
    expect(gateway.embedCalls[0]).toMatchObject({
      userId: 'user_1',
      apiKeyId: 'key_1',
      requestId: 'req_single',
      request: { model: 'mock/embed', input: ['hello'] },
    });
  });

  it('generates a request id and trims a padded header', async () => {
    const { gateway, response, controller } = setup();

    await controller.create(keyContext, dto(), response.asResponse());
    expect(gateway.embedCalls[0]?.requestId).toMatch(/^req_[0-9a-f-]{36}$/);

    await controller.create(keyContext, dto(), response.asResponse(), '  req_padded  ');
    expect(gateway.embedCalls[1]?.requestId).toBe('req_padded');
  });

  it('lets a billing rejection propagate to the exception filter', async () => {
    const { response } = setup();
    const gateway = new FakeGateway();
    gateway.error = new GatewayError('insufficient_credits', 'no funds');
    const controller = new EmbeddingsController(gateway as unknown as GatewayService);

    await expect(
      controller.create(keyContext, dto(), response.asResponse(), 'req_402'),
    ).rejects.toMatchObject({ code: 'insufficient_credits', httpStatus: 402 });
    expect(response.statusCode).toBeUndefined();
    expect(response.jsonBody).toBeUndefined();
  });
});
