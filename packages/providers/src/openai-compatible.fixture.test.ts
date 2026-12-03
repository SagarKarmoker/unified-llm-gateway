import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { GatewayError } from '@gateway/contracts';
import { OpenAiCompatibleProvider, type OpenAiChatRequest } from './openai-compatible';
import { ProviderHttpError, ProviderRequestError } from './provider-error';

interface CapturedRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: Record<string, unknown>;
}

interface FixtureReply {
  status?: number;
  body?: unknown;
  raw?: string;
  contentType?: string;
  delayMs?: number;
}

async function startFixture(responder: (request: CapturedRequest) => FixtureReply) {
  const requests: CapturedRequest[] = [];
  const timers = new Set<NodeJS.Timeout>();

  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let body: Record<string, unknown> = {};
      try {
        body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        body = { raw: text };
      }
      const captured: CapturedRequest = {
        url: request.url ?? '',
        method: request.method ?? '',
        headers: request.headers,
        body,
      };
      requests.push(captured);

      const reply = responder(captured);
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (response.destroyed) return;
        response.writeHead(reply.status ?? 200, {
          'content-type': reply.contentType ?? 'application/json',
        });
        response.end(reply.raw ?? JSON.stringify(reply.body ?? {}));
      }, reply.delayMs ?? 0);
      timers.add(timer);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: async () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}

function chatRequest(overrides: Partial<OpenAiChatRequest> = {}): OpenAiChatRequest {
  return {
    model: 'upstream-model',
    messages: [{ role: 'user' as const, content: 'hello' }],
    stream: false,
    ...overrides,
  } as OpenAiChatRequest;
}

const activeFixtures: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(activeFixtures.splice(0).map((fixture) => fixture.close()));
});

describe('OpenAiCompatibleProvider against a local HTTP fixture', () => {
  it('forwards sampling, token-limit, stop, tool and response-format fields', async () => {
    const fixture = await startFixture(() => ({
      body: {
        id: 'chatcmpl_1',
        model: 'upstream-model',
        choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 4, completion_tokens: 1 },
      },
    }));
    activeFixtures.push(fixture);

    const provider = new OpenAiCompatibleProvider({
      id: 'second',
      baseUrl: fixture.baseUrl,
      apiKey: 'test-key',
    });

    const tools = [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }];
    const responseFormat = { type: 'json_object' };

    await provider.chat(
      chatRequest({
        temperature: 0.3,
        max_tokens: 64,
        max_completion_tokens: 128,
        top_p: 0.9,
        stop: ['END'],
        tools,
        tool_choice: 'auto',
        response_format: responseFormat,
        seed: 7,
        presence_penalty: 0.1,
        frequency_penalty: -0.1,
        user: 'user-1',
        n: 1,
      }),
      new AbortController().signal,
    );

    expect(fixture.requests).toHaveLength(1);
    const [request] = fixture.requests;
    expect(request!.url).toBe('/v1/chat/completions');
    expect(request!.method).toBe('POST');
    expect(request!.headers.authorization).toBe('Bearer test-key');
    expect(request!.body).toMatchObject({
      model: 'upstream-model',
      messages: [{ role: 'user', content: 'hello' }],
      stream: false,
      temperature: 0.3,
      max_tokens: 64,
      max_completion_tokens: 128,
      top_p: 0.9,
      stop: ['END'],
      tools,
      tool_choice: 'auto',
      response_format: responseFormat,
      seed: 7,
      presence_penalty: 0.1,
      frequency_penalty: -0.1,
      user: 'user-1',
      n: 1,
    });
    expect(request!.body.stream_options).toBeUndefined();
  });

  it('streams with the same options and estimates usage when the provider omits it', async () => {
    const fixture = await startFixture(() => ({
      contentType: 'text/event-stream',
      raw: [
        'data: {"choices":[{"delta":{"content":"hello"}}]}',
        '',
        'data: {"choices":[{"delta":{"content":" world"},"finish_reason":"stop"}]}',
        '',
        'data: [DONE]',
        '',
      ].join('\n'),
    }));
    activeFixtures.push(fixture);

    const provider = new OpenAiCompatibleProvider({
      id: 'second',
      baseUrl: fixture.baseUrl,
    });

    const chunks = [];
    for await (const chunk of provider.streamChat(
      chatRequest({
        messages: [{ role: 'user', content: '12345678' }],
        stream: true,
        top_p: 0.5,
        stop: 'END',
        max_completion_tokens: 32,
      }),
      new AbortController().signal,
    )) {
      chunks.push(chunk);
    }

    expect(fixture.requests[0]!.body).toMatchObject({
      stream: true,
      stream_options: { include_usage: true },
      top_p: 0.5,
      stop: 'END',
      max_completion_tokens: 32,
    });
    expect(chunks.map((chunk) => chunk.delta).join('')).toBe('hello world');
    const final = chunks[chunks.length - 1]!;
    expect(final.done).toBe(true);
    expect(final.finishReason).toBe('stop');
    // 8 prompt chars / 4 = 2; 11 completion chars / 4 = 3 (default heuristic).
    expect(final.usage).toEqual({ promptTokens: 2, completionTokens: 3 });
  });

  it('rejects unsupported options with a typed error before any network call', async () => {
    const fixture = await startFixture(() => ({ body: {} }));
    activeFixtures.push(fixture);

    const provider = new OpenAiCompatibleProvider({ id: 'second', baseUrl: fixture.baseUrl });

    const unsupported: [string, Partial<OpenAiChatRequest>][] = [
      ['n', { n: 2 }],
      ['logprobs', { logprobs: true }],
      ['temperature', { temperature: 3 }],
      ['top_p', { top_p: 1.5 }],
      ['stop', { stop: ['a', 'b', 'c', 'd', 'e'] }],
      ['max_tokens', { max_tokens: 0 }],
      ['max_completion_tokens', { max_completion_tokens: 1.5 }],
      ['tools', { tools: [] }],
      ['response_format', { response_format: { type: 'yaml' } }],
    ];

    for (const [option, overrides] of unsupported) {
      await expect(
        provider.chat(chatRequest(overrides), new AbortController().signal),
      ).rejects.toMatchObject({
        name: 'ProviderRequestError',
        code: 'invalid_request',
        option,
      });
    }

    expect(fixture.requests).toHaveLength(0);
  });

  it('maps provider HTTP statuses onto stable gateway codes', async () => {
    let status = 400;
    const fixture = await startFixture(() => ({ status, raw: 'upstream says no' }));
    activeFixtures.push(fixture);

    const provider = new OpenAiCompatibleProvider({ id: 'second', baseUrl: fixture.baseUrl });
    const cases: [number, string][] = [
      [400, 'invalid_request'],
      [422, 'invalid_request'],
      [404, 'model_not_allowed'],
      [408, 'upstream_timeout'],
      [401, 'provider_unavailable'],
      [403, 'provider_unavailable'],
      [429, 'provider_unavailable'],
      [500, 'provider_unavailable'],
      [503, 'provider_unavailable'],
      [504, 'upstream_timeout'],
    ];

    for (const [httpStatus, expectedCode] of cases) {
      status = httpStatus;
      const failure = await provider
        .chat(chatRequest(), new AbortController().signal)
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(ProviderHttpError);
      expect(failure).toBeInstanceOf(GatewayError);
      expect(failure).toMatchObject({ code: expectedCode, status: httpStatus, providerId: 'second' });
      expect((failure as Error).message).toContain(String(httpStatus));
    }
  });

  it('maps a provider timeout onto upstream_timeout and keeps caller aborts distinct', async () => {
    const fixture = await startFixture(() => ({ delayMs: 200, body: {} }));
    activeFixtures.push(fixture);

    const provider = new OpenAiCompatibleProvider({
      id: 'second',
      baseUrl: fixture.baseUrl,
      timeoutMs: 20,
    });

    await expect(
      provider.chat(chatRequest(), new AbortController().signal),
    ).rejects.toMatchObject({ name: 'GatewayError', code: 'upstream_timeout', httpStatus: 503 });

    const caller = new AbortController();
    const pending = provider.chat(chatRequest(), caller.signal);
    caller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('applies the per-provider token override end to end', async () => {
    const fixture = await startFixture(() => ({
      body: {
        choices: [{ message: { content: '🙂🙂🙂🙂' }, finish_reason: 'stop' }],
      },
    }));
    activeFixtures.push(fixture);

    const provider = new OpenAiCompatibleProvider({
      id: 'acme',
      baseUrl: fixture.baseUrl,
      env: { TOKEN_CHARS_PER_TOKEN_ACME: '2' },
    });

    const result = await provider.chat(
      chatRequest({ messages: [{ role: 'user', content: '12345678' }] }),
      new AbortController().signal,
    );

    // 8 prompt code points / 2 = 4; 4 emoji code points / 2 = 2.
    expect(result.usage).toEqual({ promptTokens: 4, completionTokens: 2 });
  });

  it('prices empty completion content as zero tokens, never below zero', async () => {
    const fixture = await startFixture(() => ({
      body: { choices: [{ message: { content: '' }, finish_reason: 'stop' }] },
    }));
    activeFixtures.push(fixture);

    const provider = new OpenAiCompatibleProvider({ id: 'acme', baseUrl: fixture.baseUrl });
    const result = await provider.chat(
      chatRequest({ messages: [{ role: 'user', content: '1234' }] }),
      new AbortController().signal,
    );

    expect(result.usage).toEqual({ promptTokens: 1, completionTokens: 0 });
  });
});

describe('ProviderRequestError shape', () => {
  it('carries the offending option for clients', () => {
    const error = new ProviderRequestError('top_p', 'bad top_p', 'second');
    expect(error.code).toBe('invalid_request');
    expect(error.httpStatus).toBe(400);
    expect(error.details).toEqual({ option: 'top_p', provider: 'second' });
    expect(error.toJSON().error.code).toBe('invalid_request');
  });
});
