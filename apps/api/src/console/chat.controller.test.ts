import { describe, expect, it } from 'vitest';
import { GatewayError } from '@gateway/contracts';
import { ConsoleChatController } from './chat.controller';

const request = { user: { id: 'user_1' } } as never;

interface FakeResponse {
  writes: string[];
  headers: Record<string, string>;
  statusCode: number;
  ended: boolean;
  headersSent: boolean;
  body?: unknown;
  setHeader(name: string, value: string): void;
  status(code: number): FakeResponse;
  json(body: unknown): void;
  write(chunk: string): boolean;
  end(): void;
  on(event: string, handler: () => void): FakeResponse;
}

function fakeResponse(): FakeResponse {
  const response: FakeResponse = {
    writes: [],
    headers: {},
    statusCode: 200,
    ended: false,
    headersSent: false,
    setHeader(name, value) {
      response.headers[name.toLowerCase()] = value;
    },
    status(code) {
      response.statusCode = code;
      return response;
    },
    json(body) {
      response.body = body;
      response.ended = true;
    },
    write(chunk) {
      response.writes.push(chunk);
      response.headersSent = true;
      return true;
    },
    end() {
      response.ended = true;
    },
    on() {
      return response;
    },
  };
  return response;
}

const completion = {
  completion: {
    id: 'cmpl_1',
    model: 'mock/echo',
    provider: 'mock',
    content: 'hello from the playground',
    finishReason: 'stop' as const,
    usage: { promptTokens: 3, completionTokens: 4 },
  },
  chargedMicro: 11n,
  requestId: 'req_1',
  aborted: false,
  provider: 'mock',
};

function controllerWith(result?: unknown, error?: unknown, errorAfterChunk?: unknown) {
  const calls: unknown[] = [];
  const gateway = {
    complete: async (input: unknown) => {
      calls.push(input);
      if (error) throw error;
      return result;
    },
    stream: async (
      input: unknown,
      onChunk: (chunk: { delta?: string; done?: boolean; finishReason?: string }) => void,
    ) => {
      calls.push(input);
      if (errorAfterChunk) {
        onChunk({ delta: 'hello ' });
        throw errorAfterChunk;
      }
      if (error) throw error;
      onChunk({ delta: 'hello ' });
      onChunk({ delta: 'world', done: true, finishReason: 'stop' });
      return { ...(result as object), provider: 'mock' };
    },
  };
  return { controller: new ConsoleChatController(gateway as never), calls };
}

const body = {
  model: 'mock/echo',
  messages: [{ role: 'user' as const, content: 'hi' }],
};

describe('ConsoleChatController', () => {
  it('bills the session user and returns the OpenAI shape', async () => {
    const { controller, calls } = controllerWith(completion);
    const response = fakeResponse();
    await controller.create(request, body, response as never, 'req_1');

    expect(calls[0]).toMatchObject({ userId: 'user_1', apiKeyId: 'console', requestId: 'req_1' });
    const payload = response.body as {
      choices: { message: { content: string } }[];
      usage: { total_tokens: number };
      gateway: { charged_micro: string };
      model: string;
    };
    expect(payload.choices[0]?.message.content).toBe('hello from the playground');
    expect(payload.usage.total_tokens).toBe(7);
    expect(payload.gateway.charged_micro).toBe('11');
    expect(payload.model).toBe('mock/echo');
    expect(response.statusCode).toBe(200);
  });

  it('generates a request id when the header is absent', async () => {
    const { controller, calls } = controllerWith(completion);
    await controller.create(request, body, fakeResponse() as never);
    expect((calls[0] as { requestId: string }).requestId).toMatch(/^req_/);
  });

  it('streams SSE chunks, then usage and [DONE]', async () => {
    const { controller } = controllerWith(completion);
    const response = fakeResponse();
    await controller.create(request, { ...body, stream: true }, response as never, 'req_1');

    expect(response.headers['content-type']).toContain('text/event-stream');
    expect(response.headers['x-accel-buffering']).toBe('no');
    const events = response.writes
      .filter((line) => line.startsWith('data: '))
      .map((line) => line.slice(6).trim());
    expect(events.at(-1)).toBe('[DONE]');

    const chunks = events.slice(0, -1).map((event) => JSON.parse(event));
    expect(chunks[0].choices[0].delta.content).toBe('hello ');
    expect(chunks[1].choices[0].delta.content).toBe('world');
    const final = chunks.at(-1);
    expect(final.usage).toEqual({ prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 });
    expect(final.gateway).toMatchObject({ charged_micro: '11', aborted: false });
    expect(response.ended).toBe(true);
  });

  it('streams a mid-flight error as an SSE event once bytes were written', async () => {
    const error = new GatewayError('provider_unavailable', 'Provider failed mid-stream');
    const { controller } = controllerWith(undefined, undefined, error);
    const response = fakeResponse();
    await controller.create(request, { ...body, stream: true }, response as never, 'req_1');
    const events = response.writes.filter((line) => line.startsWith('data: '));
    expect(events.length).toBe(2);
    expect(events[0]).toContain('hello ');
    expect(events[1]).toContain('provider_unavailable');
    expect(events[1]).not.toContain('[DONE]');
    expect(response.ended).toBe(true);
  });

  it('propagates billing errors unchanged', async () => {
    const error = new GatewayError('insufficient_credits', 'Top up first');
    const { controller } = controllerWith(undefined, error);
    await expect(controller.create(request, body, fakeResponse() as never, 'req_1')).rejects.toBe(
      error,
    );
  });
});
