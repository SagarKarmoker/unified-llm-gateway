import { describe, expect, it } from 'vitest';
import { GatewayError, type NormalizedChunk } from '@gateway/contracts';
import type { Response } from 'express';
import type { ApiKeyContext } from '../keys/api-key.guard';
import { ChatController } from './chat.controller';
import type { ChatCompletionDto } from './chat.dto';
import type { CompleteInput, CompletionResult, GatewayService } from './gateway.service';

/** Minimal Express `Response` double: records headers, writes and end-of-stream bookkeeping. */
class FakeResponse {
  readonly headers: Record<string, string> = {};
  readonly writes: string[] = [];
  statusCode: number | undefined;
  jsonBody: unknown;
  headersSent = false;
  writableEnded = false;
  ended = false;
  flushHeadersCalls = 0;
  /** Real Express `flushHeaders()` sends the head immediately, so `headersSent` turns true. */
  flushSendsHeaders = false;
  private readonly listeners = new Map<string, (() => void)[]>();

  setHeader(name: string, value: string): this {
    this.headers[name.toLowerCase()] = value;
    return this;
  }

  flushHeaders(): void {
    this.flushHeadersCalls += 1;
    if (this.flushSendsHeaders) this.headersSent = true;
  }

  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  json(body: unknown): this {
    this.jsonBody = body;
    this.headersSent = true;
    this.end();
    return this;
  }

  write(chunk: string): boolean {
    this.writes.push(chunk);
    this.headersSent = true;
    return true;
  }

  end(): this {
    this.ended = true;
    this.writableEnded = true;
    return this;
  }

  on(event: string, listener: () => void): this {
    const existing = this.listeners.get(event) ?? [];
    existing.push(listener);
    this.listeners.set(event, existing);
    return this;
  }

  emit(event: string): void {
    for (const listener of this.listeners.get(event) ?? []) listener();
  }

  asResponse(): Response {
    return this as unknown as Response;
  }
}

const completion: CompletionResult = {
  completion: {
    id: 'cmpl_1',
    model: 'mock/echo',
    provider: 'mock',
    content: 'Hello!',
    finishReason: 'stop',
    usage: { promptTokens: 3, completionTokens: 5 },
  },
  chargedMicro: 12_345n,
  requestId: 'req_test_1',
  aborted: false,
  provider: 'mock',
};

/** Gateway double: records inputs, replays scripted chunks, can fail at a chosen point. */
class FakeGateway {
  readonly completeCalls: CompleteInput[] = [];
  readonly streamCalls: CompleteInput[] = [];
  chunks: NormalizedChunk[] = [];
  completing: CompletionResult = completion;
  streaming: CompletionResult = completion;
  error: unknown;
  /** How many scripted chunks are delivered before `error` is thrown. */
  chunksBeforeError = Number.POSITIVE_INFINITY;
  onStreamStart?: () => void;

  async complete(input: CompleteInput): Promise<CompletionResult> {
    this.completeCalls.push(input);
    return this.completing;
  }

  async stream(input: CompleteInput, onChunk: (chunk: NormalizedChunk) => void): Promise<CompletionResult> {
    this.streamCalls.push(input);
    this.onStreamStart?.();
    let emitted = 0;
    for (const chunk of this.chunks) {
      if (emitted >= this.chunksBeforeError) break;
      emitted += 1;
      onChunk(chunk);
    }
    if (this.error) throw this.error;
    return this.streaming;
  }
}

const keyContext: ApiKeyContext = { apiKeyId: 'key_1', userId: 'user_1', scopes: ['chat'] };

function dto(overrides: Partial<Record<string, unknown>> = {}): ChatCompletionDto {
  return {
    model: 'mock/echo',
    messages: [{ role: 'user', content: 'hi' }],
    ...overrides,
  } as unknown as ChatCompletionDto;
}

function controllerFor(gateway: FakeGateway): ChatController {
  return new ChatController(gateway as unknown as GatewayService);
}

function dataPayload(line: string | undefined): Record<string, any> {
  expect(line?.startsWith('data: ')).toBe(true);
  expect(line?.endsWith('\n\n')).toBe(true);
  return JSON.parse((line as string).slice('data: '.length)) as Record<string, any>;
}

function setup(): { gateway: FakeGateway; response: FakeResponse; controller: ChatController } {
  const gateway = new FakeGateway();
  const response = new FakeResponse();
  return { gateway, response, controller: controllerFor(gateway) };
}

describe('ChatController (stream=false)', () => {
  it('returns an OpenAI-compatible chat.completion with gateway billing fields', async () => {
    const { gateway, response, controller } = setup();
    const body = dto();

    await controller.create(keyContext, body, response.asResponse(), 'req_test_1');

    expect(response.statusCode).toBe(200);
    const payload = response.jsonBody as Record<string, any>;
    expect(payload).toMatchObject({
      id: 'cmpl_1',
      object: 'chat.completion',
      model: 'mock/echo',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'Hello!' },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 3, completion_tokens: 5, total_tokens: 8 },
      gateway: { request_id: 'req_test_1', charged_micro: '12345' },
    });
    expect(typeof payload.created).toBe('number');
    expect(Object.keys(payload).sort()).toEqual([
      'choices',
      'created',
      'gateway',
      'id',
      'model',
      'object',
      'usage',
    ]);
    expect(response.writes).toEqual([]);
    expect(response.writableEnded).toBe(true);
  });

  it('forwards the authenticated key context and the DTO untouched to the service', async () => {
    const { gateway, response, controller } = setup();
    const body = dto({ stream: false });

    await controller.create(keyContext, body, response.asResponse(), 'req_abc');

    expect(gateway.completeCalls).toHaveLength(1);
    expect(gateway.completeCalls[0]).toMatchObject({
      userId: 'user_1',
      apiKeyId: 'key_1',
      requestId: 'req_abc',
    });
    expect(gateway.completeCalls[0]?.request).toBe(body);
    expect(gateway.streamCalls).toEqual([]);
  });

  it('treats a missing stream flag as non-streaming', async () => {
    const { gateway, response, controller } = setup();

    await controller.create(keyContext, dto(), response.asResponse(), 'req_no_stream');

    expect(gateway.completeCalls).toHaveLength(1);
    expect(gateway.streamCalls).toEqual([]);
  });

  it('generates a request id when the header is absent', async () => {
    const { gateway, response, controller } = setup();

    await controller.create(keyContext, dto(), response.asResponse());

    const requestId = gateway.completeCalls[0]?.requestId ?? '';
    expect(requestId).toMatch(/^req_[0-9a-f-]{36}$/);
    expect((response.jsonBody as Record<string, any>).gateway.request_id).toBe(requestId);
  });

  it('trims a padded request id header (keep-alive clients reuse headers)', async () => {
    const { gateway, response, controller } = setup();

    await controller.create(keyContext, dto(), response.asResponse(), '  req_padded  ');

    expect(gateway.completeCalls[0]?.requestId).toBe('req_padded');
  });

  it('does not touch the response when the service rejects (the guard maps errors)', async () => {
    const gateway = new FakeGateway();
    const response = new FakeResponse();
    const controller = controllerFor(gateway);
    gateway.complete = async () => {
      throw new GatewayError('insufficient_credits', 'no funds');
    };

    await expect(controller.create(keyContext, dto(), response.asResponse(), 'req_x')).rejects.toMatchObject({
      code: 'insufficient_credits',
      httpStatus: 402,
    });
    expect(response.statusCode).toBeUndefined();
    expect(response.writes).toEqual([]);
  });
});

describe('ChatController (stream=true)', () => {
  const streamChunks: NormalizedChunk[] = [
    { id: 'chunk_1', delta: 'Hel', done: false },
    { id: 'chunk_2', delta: 'lo', done: true, finishReason: 'stop', usage: { promptTokens: 3, completionTokens: 5 } },
  ];

  it('sets SSE headers and relays chunks as `data:` lines ending with [DONE]', async () => {
    const { gateway, response, controller } = setup();
    gateway.chunks = streamChunks;

    await controller.create(keyContext, dto({ stream: true }), response.asResponse(), 'req_stream_1');

    expect(response.headers).toEqual({
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-request-id': 'req_stream_1',
    });
    expect(response.flushHeadersCalls).toBe(0);
    expect(response.statusCode).toBeUndefined();
    expect(response.jsonBody).toBeUndefined();

    expect(response.writes).toHaveLength(3);
    const first = dataPayload(response.writes[0]);
    expect(first).toMatchObject({
      id: 'cmpl_req_stream_1',
      object: 'chat.completion.chunk',
      model: 'mock/echo',
      choices: [{ index: 0, delta: { content: 'Hel' }, finish_reason: null }],
    });
    expect(typeof first.created).toBe('number');

    const second = dataPayload(response.writes[1]);
    expect(second.choices).toEqual([{ index: 0, delta: { content: 'lo' }, finish_reason: 'stop' }]);

    expect(response.writes[2]).toBe('data: [DONE]\n\n');
    expect(response.writes.filter((line) => line === 'data: [DONE]\n\n')).toHaveLength(1);
    expect(response.ended).toBe(true);
    expect(response.writableEnded).toBe(true);
  });

  it('passes an abort signal and the resolved request id to the gateway', async () => {
    const { gateway, response, controller } = setup();
    gateway.chunks = streamChunks;

    await controller.create(keyContext, dto({ stream: true }), response.asResponse(), 'req_signal');

    expect(gateway.completeCalls).toEqual([]);
    expect(gateway.streamCalls).toHaveLength(1);
    const input = gateway.streamCalls[0];
    expect(input).toMatchObject({ userId: 'user_1', apiKeyId: 'key_1', requestId: 'req_signal' });
    expect(input?.signal).toBeInstanceOf(AbortSignal);
    expect(input?.signal?.aborted).toBe(false);
    expect(response.headers['x-request-id']).toBe('req_signal');
  });

  it('emits an empty delta object when a chunk carries no content', async () => {
    const { gateway, response, controller } = setup();
    gateway.chunks = [
      { id: 'chunk_1', delta: '', done: false },
      { id: 'chunk_2', delta: '', done: true, finishReason: 'stop' },
    ];

    await controller.create(keyContext, dto({ stream: true }), response.asResponse(), 'req_empty');

    expect(dataPayload(response.writes[0]).choices).toEqual([
      { index: 0, delta: {}, finish_reason: null },
    ]);
    expect(dataPayload(response.writes[1]).choices).toEqual([
      { index: 0, delta: {}, finish_reason: 'stop' },
    ]);
  });

  it('aborts the upstream signal when the client disconnects mid-stream', async () => {
    const { gateway, response, controller } = setup();
    gateway.chunks = streamChunks;
    gateway.onStreamStart = () => response.emit('close');

    await controller.create(keyContext, dto({ stream: true }), response.asResponse(), 'req_close');

    expect(gateway.streamCalls[0]?.signal?.aborted).toBe(true);
  });

  it('does not abort after a completed stream (close fires on normal end too)', async () => {
    const { gateway, response, controller } = setup();
    gateway.chunks = streamChunks;

    await controller.create(keyContext, dto({ stream: true }), response.asResponse(), 'req_done');
    response.emit('close');

    expect(gateway.streamCalls[0]?.signal?.aborted).toBe(false);
  });

  describe('error path before headers are sent', () => {
    it('returns 502 with the mapped body when the gateway fails upstream', async () => {
      const { gateway, response, controller } = setup();
      gateway.error = new GatewayError('provider_unavailable', 'upstream exploded');

      await controller.create(keyContext, dto({ stream: true }), response.asResponse(), 'req_err');

      expect(response.statusCode).toBe(502);
      expect(response.jsonBody).toEqual({
        error: {
          message: 'upstream exploded',
          type: 'upstream_error',
          code: 'provider_unavailable',
        },
      });
      expect(response.writes).toEqual([]);
      expect(response.ended).toBe(true);
      // The head is not flushed until the first chunk, so the JSON status is honoured.
      expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
      expect(response.writableEnded).toBe(true);
    });

    it('returns 503 for an upstream timeout', async () => {
      const { gateway, response, controller } = setup();
      gateway.error = new GatewayError('upstream_timeout', 'provider timed out');

      await controller.create(keyContext, dto({ stream: true }), response.asResponse(), 'req_timeout');

      expect(response.statusCode).toBe(503);
      expect((response.jsonBody as Record<string, any>).error.code).toBe('upstream_timeout');
      expect(response.writes).toEqual([]);
    });

    it('relays the error as a `data:` line when a chunk was already sent', async () => {
      const { gateway, response, controller } = setup();
      gateway.chunks = [streamChunks[0]!];
      gateway.chunksBeforeError = 1;
      gateway.error = new GatewayError('provider_unavailable', 'no capacity');

      await controller.create(keyContext, dto({ stream: true }), response.asResponse(), 'req_flushed');

      expect(response.statusCode).toBeUndefined();
      expect(response.jsonBody).toBeUndefined();
      expect(response.writes).toHaveLength(2);
      expect(dataPayload(response.writes[1]).error.code).toBe('provider_unavailable');
      expect(response.writes).not.toContain('data: [DONE]\n\n');
      expect(response.ended).toBe(true);
    });

    it('returns 500 with a sanitized body for unexpected errors', async () => {
      const { gateway, response, controller } = setup();
      gateway.error = new Error('boom: secret provider detail');

      await controller.create(keyContext, dto({ stream: true }), response.asResponse(), 'req_boom');

      expect(response.statusCode).toBe(500);
      expect(response.jsonBody).toEqual({
        error: { message: 'Internal server error', type: 'server_error', code: 'internal_error' },
      });
      expect(JSON.stringify(response.jsonBody)).not.toContain('secret provider detail');
    });
  });

  describe('error path after headers are sent', () => {
    it('writes the error as a final data line instead of changing the status', async () => {
      const { gateway, response, controller } = setup();
      gateway.chunks = streamChunks;
      gateway.chunksBeforeError = 1;
      gateway.error = new GatewayError('provider_unavailable', 'dropped mid-stream');

      await controller.create(keyContext, dto({ stream: true }), response.asResponse(), 'req_mid');

      expect(response.statusCode).toBeUndefined();
      expect(response.jsonBody).toBeUndefined();
      expect(response.writes).toHaveLength(2);
      expect(dataPayload(response.writes[0]).choices).toEqual([
        { index: 0, delta: { content: 'Hel' }, finish_reason: null },
      ]);
      expect(dataPayload(response.writes[1])).toEqual({
        error: {
          message: 'dropped mid-stream',
          type: 'upstream_error',
          code: 'provider_unavailable',
        },
      });
      // No terminal marker: the stream failed, and exactly one `end` closes it.
      expect(response.writes).not.toContain('data: [DONE]\n\n');
      expect(response.ended).toBe(true);
    });
  });
});
