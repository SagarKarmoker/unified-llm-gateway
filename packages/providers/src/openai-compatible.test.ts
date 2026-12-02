import { afterEach, describe, expect, it } from 'vitest';
import { ConfiguredProvider } from './configured-provider';
import { OpenAiCompatibleProvider } from './openai-compatible';
import { MockProvider } from './mock-provider';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function sseResponse(events: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const event of events) controller.enqueue(encoder.encode(`data: ${event}\n\n`));
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

describe('OpenAiCompatibleProvider', () => {
  it('maps a chat completion and sends the bearer token', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      seen = { url: String(url), init };
      return new Response(
        JSON.stringify({
          id: 'chatcmpl_1',
          model: 'gpt-4o-mini',
          choices: [{ message: { content: 'hi there' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 3, completion_tokens: 2 },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const provider = new OpenAiCompatibleProvider({
      id: 'oai',
      baseUrl: 'https://api.example.com/v1/',
      apiKey: 'secret',
    });
    const completion = await provider.chat(
      { model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'hello' }], stream: false },
      new AbortController().signal,
    );

    expect(completion).toMatchObject({
      id: 'chatcmpl_1',
      provider: 'oai',
      content: 'hi there',
      finishReason: 'stop',
      usage: { promptTokens: 3, completionTokens: 2 },
    });
    expect(seen!.url).toBe('https://api.example.com/v1/chat/completions');
    expect((seen!.init.headers as Record<string, string>).authorization).toBe('Bearer secret');
    expect(provider.requiresPricing).toBe(true);
    expect(provider.estimateCostMicro()).toBe(0n);
  });

  it('throws on a non-2xx response', async () => {
    globalThis.fetch = (async () => new Response('nope', { status: 429 })) as unknown as typeof fetch;
    const provider = new OpenAiCompatibleProvider({ id: 'oai', baseUrl: 'https://api.example.com/v1' });
    await expect(
      provider.chat({ model: 'm', messages: [{ role: 'user', content: 'x' }], stream: false }, new AbortController().signal),
    ).rejects.toThrow(/429/);
  });

  it('maps an embeddings response and preserves request order', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      seen = { url: String(url), init };
      return new Response(
        JSON.stringify({
          model: 'text-embedding-3-small',
          object: 'list',
          data: [
            { object: 'embedding', index: 1, embedding: [0.3, 0.4] },
            { object: 'embedding', index: 0, embedding: [0.1, 0.2] },
          ],
          usage: { prompt_tokens: 7, total_tokens: 7 },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const provider = new OpenAiCompatibleProvider({
      id: 'oai',
      baseUrl: 'https://api.example.com/v1/',
      apiKey: 'secret',
    });
    const result = await provider.embeddings(
      { model: 'text-embedding-3-small', input: ['one', 'two'] },
      new AbortController().signal,
    );

    expect(seen!.url).toBe('https://api.example.com/v1/embeddings');
    expect((seen!.init.headers as Record<string, string>).authorization).toBe('Bearer secret');
    expect(JSON.parse(String(seen!.init.body))).toEqual({
      model: 'text-embedding-3-small',
      input: ['one', 'two'],
    });
    expect(result).toMatchObject({
      model: 'text-embedding-3-small',
      provider: 'oai',
      embeddings: [
        [0.1, 0.2],
        [0.3, 0.4],
      ],
      usage: { promptTokens: 7 },
    });
  });

  it('estimates prompt tokens when the provider omits usage', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ data: [{ index: 0, embedding: [1] }] }), {
        status: 200,
      })) as unknown as typeof fetch;

    const provider = new OpenAiCompatibleProvider({ id: 'oai', baseUrl: 'https://api.example.com/v1' });
    const result = await provider.embeddings(
      { model: 'm', input: ['12345678'] },
      new AbortController().signal,
    );
    expect(result.usage).toEqual({ promptTokens: 2 });
  });

  it('throws on a non-2xx embeddings response', async () => {
    globalThis.fetch = (async () => new Response('nope', { status: 400 })) as unknown as typeof fetch;
    const provider = new OpenAiCompatibleProvider({ id: 'oai', baseUrl: 'https://api.example.com/v1' });
    await expect(
      provider.embeddings({ model: 'm', input: ['x'] }, new AbortController().signal),
    ).rejects.toThrow(/400/);
  });

  it('parses SSE chunks and yields terminal usage', async () => {
    globalThis.fetch = (async () =>
      sseResponse([
        JSON.stringify({ choices: [{ delta: { content: 'he' } }] }),
        JSON.stringify({ choices: [{ delta: { content: 'llo' }, finish_reason: 'stop' }] }),
        JSON.stringify({ choices: [], usage: { prompt_tokens: 2, completion_tokens: 3 } }),
      ])) as unknown as typeof fetch;

    const provider = new OpenAiCompatibleProvider({ id: 'oai', baseUrl: 'https://api.example.com/v1' });
    const chunks = [];
    for await (const chunk of provider.streamChat(
      { model: 'm', messages: [{ role: 'user', content: 'x' }], stream: true },
      new AbortController().signal,
    )) {
      chunks.push(chunk);
    }

    expect(chunks.map((chunk) => chunk.delta).join('')).toBe('hello');
    const last = chunks[chunks.length - 1]!;
    expect(last.done).toBe(true);
    expect(last.usage).toEqual({ promptTokens: 2, completionTokens: 3 });
  });
});

describe('ConfiguredProvider', () => {
  it('routes aliases and rewrites the upstream model id', async () => {
    const calls: string[] = [];
    const inner = new MockProvider();
    const originalChat = inner.chat.bind(inner);
    inner.chat = async (request, signal) => {
      calls.push(request.model);
      return originalChat(request, signal);
    };

    const provider = new ConfiguredProvider(inner, new Map([['mock/echo', 'echo']]), 'mock');
    expect(provider.supports('mock/echo')).toBe(true);
    expect(provider.supports('nope')).toBe(false);
    expect(provider.models()).toEqual(['mock/echo']);

    await provider.chat(
      { model: 'mock/echo', messages: [{ role: 'user', content: 'hi' }], stream: false },
      new AbortController().signal,
    );
    expect(calls).toEqual(['echo']);
  });
});
