import { describe, expect, it, vi } from 'vitest';
import { createGatewayClient, type GatewayFetch } from './client';
import { GatewayApiError, isGatewayApiError } from './errors';

const BASE_URL = 'https://gateway.test';

interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

/** Records every call and replies with whatever the handler returns. */
function stubFetch(handler: (call: Call) => Response | Promise<Response>): {
  fetch: GatewayFetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetch: GatewayFetch = async (url, init) => {
    const call = { url, init };
    calls.push(call);
    return handler(call);
  };
  return { fetch, calls };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function client(fetchImpl: GatewayFetch, baseUrl = BASE_URL) {
  return createGatewayClient({ baseUrl, apiKey: 'sk_ullm_test_key', fetch: fetchImpl });
}

function headersOf(call: Call): Record<string, string> {
  return call.init.headers as Record<string, string>;
}

/** Await a call that must reject, and hand back the typed error. */
async function failure(promise: Promise<unknown>): Promise<GatewayApiError> {
  try {
    await promise;
  } catch (thrown) {
    expect(thrown).toBeInstanceOf(GatewayApiError);
    return thrown as GatewayApiError;
  }
  throw new Error('expected the call to reject');
}

describe('createGatewayClient', () => {
  it('rejects missing configuration', () => {
    expect(() => createGatewayClient({ baseUrl: '', apiKey: 'k' })).toThrow(TypeError);
    expect(() => createGatewayClient({ baseUrl: BASE_URL, apiKey: '  ' })).toThrow(TypeError);
  });

  it('does not require a custom fetch (uses globalThis.fetch)', async () => {
    const original = globalThis.fetch;
    const seen: string[] = [];
    globalThis.fetch = (async (url: string) => {
      seen.push(url);
      return json({ object: 'list', data: [] });
    }) as unknown as typeof fetch;
    try {
      const models = await createGatewayClient({ baseUrl: BASE_URL, apiKey: 'k' }).models.list();
      expect(models).toEqual({ object: 'list', data: [] });
      expect(seen).toEqual([`${BASE_URL}/v1/models`]);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('models.list', () => {
  it('GETs /v1/models with the bearer token and parses the list', async () => {
    const body = {
      object: 'list',
      data: [{ id: 'mock/echo', object: 'model', owned_by: 'mock' }],
    };
    const { fetch, calls } = stubFetch(() => json(body));

    const result = await client(fetch).models.list();

    expect(result).toEqual(body);
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe(`${BASE_URL}/v1/models`);
    expect(call?.init.method).toBe('GET');
    expect(call?.init.body).toBeUndefined();
    const headers = headersOf(call!);
    expect(headers.authorization).toBe('Bearer sk_ullm_test_key');
    expect(headers.accept).toBe('application/json');
    expect(headers['content-type']).toBeUndefined();
    // Billed endpoints require the header; the client always sends one for log correlation.
    expect(headers['x-request-id']).toMatch(/^req_/);
  });

  it('falls back to a timestamp id when crypto.randomUUID is unavailable', async () => {
    vi.stubGlobal('crypto', {});
    try {
      const { fetch, calls } = stubFetch(() => json({ object: 'list', data: [] }));
      await client(fetch).models.list();
      expect(headersOf(calls[0]!)['x-request-id']).toMatch(/^req_[a-z0-9]+$/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('normalises trailing slashes in baseUrl', async () => {
    const { fetch, calls } = stubFetch(() => json({ object: 'list', data: [] }));

    await client(fetch, `${BASE_URL}/`).models.list();
    await client(fetch, `${BASE_URL}///`).models.list();

    expect(calls.map((call) => call.url)).toEqual([
      `${BASE_URL}/v1/models`,
      `${BASE_URL}/v1/models`,
    ]);
  });
});

describe('chat.completions.create', () => {
  it('POSTs the documented body and parses the completion', async () => {
    const responseBody = {
      id: 'cmpl_1',
      object: 'chat.completion',
      created: 1_700_000_000,
      model: 'mock/echo',
      choices: [
        { index: 0, message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' },
      ],
      usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
      gateway: { request_id: 'req_abc', charged_micro: '1234' },
    };
    const { fetch, calls } = stubFetch(() => json(responseBody));

    const request = {
      model: 'mock/echo',
      messages: [{ role: 'user' as const, content: 'hello' }],
      temperature: 0.2,
      max_tokens: 16,
    };
    const result = await client(fetch).chat.completions.create(request);

    expect(result).toEqual(responseBody);
    expect(result.gateway.charged_micro).toBe('1234');
    const [call] = calls;
    expect(call?.url).toBe(`${BASE_URL}/v1/chat/completions`);
    expect(call?.init.method).toBe('POST');
    expect(headersOf(call!)['content-type']).toBe('application/json');
    // The body is sent verbatim: no injected defaults, no dropped fields.
    expect(JSON.parse(call!.init.body as string)).toEqual(request);
  });

  it('refuses stream=true before issuing a request', () => {
    const { fetch, calls } = stubFetch(() => json({}));
    const gateway = client(fetch);

    expect(() =>
      gateway.chat.completions.create({
        model: 'mock/echo',
        messages: [{ role: 'user', content: 'hi' }],
        stream: true as never,
      }),
    ).toThrow(/does not support streaming/);
    expect(calls).toHaveLength(0);
  });
});

describe('embeddings.create', () => {
  it('POSTs a single-string input and parses vectors', async () => {
    const responseBody = {
      object: 'list',
      data: [{ object: 'embedding', index: 0, embedding: [0.1, -0.2] }],
      model: 'mock/embed',
      usage: { prompt_tokens: 2, total_tokens: 2 },
      gateway: { request_id: 'req_e', charged_micro: '10' },
    };
    const { fetch, calls } = stubFetch(() => json(responseBody));

    const result = await client(fetch).embeddings.create({ model: 'mock/embed', input: 'hello' });

    expect(result.data[0]?.embedding).toEqual([0.1, -0.2]);
    const [call] = calls;
    expect(call?.url).toBe(`${BASE_URL}/v1/embeddings`);
    expect(JSON.parse(call!.init.body as string)).toEqual({ model: 'mock/embed', input: 'hello' });
  });
});

describe('credits.balance', () => {
  it('keeps micro-USD amounts as strings', async () => {
    const body = {
      availableMicro: '12500000',
      reservedMicro: '0',
      availableUsd: '12.500000',
    };
    const { fetch, calls } = stubFetch(() => json(body));

    const balance = await client(fetch).credits.balance();

    expect(balance).toEqual(body);
    expect(calls[0]?.url).toBe(`${BASE_URL}/v1/credits/balance`);
    expect(calls[0]?.init.method).toBe('GET');
  });
});

describe('error mapping', () => {
  it('throws GatewayApiError from the { error: { code, message } } envelope', async () => {
    const { fetch } = stubFetch(() =>
      json(
        {
          error: {
            message: 'Balance too low',
            type: 'billing_error',
            code: 'insufficient_credits',
            details: { required: '1000' },
          },
        },
        402,
        { 'x-request-id': 'req_server' },
      ),
    );

    const error = await failure(
      client(fetch).chat.completions.create({
        model: 'mock/echo',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );

    expect(isGatewayApiError(error)).toBe(true);
    const apiError = error;
    expect(apiError.name).toBe('GatewayApiError');
    expect(apiError.message).toBe('Balance too low');
    expect(apiError.status).toBe(402);
    expect(apiError.code).toBe('insufficient_credits');
    expect(apiError.details).toEqual({ required: '1000' });
    expect(apiError.requestId).toBe('req_server');
    expect(apiError.retryable).toBe(false);
    expect(apiError.toJSON()).toEqual({
      error: { code: 'insufficient_credits', message: 'Balance too low', status: 402 },
    });
  });

  it('marks 429 and 5xx as retryable and synthesizes a code without a body', async () => {
    const limited = await failure(
      client(stubFetch(() => new Response('', { status: 429 })).fetch).models.list(),
    );
    expect(limited.status).toBe(429);
    expect(limited.code).toBe('rate_limited');
    expect(limited.retryable).toBe(true);

    const unavailable = await failure(
      client(stubFetch(() => new Response('<html>502</html>', { status: 502 })).fetch).models.list(),
    );
    expect(unavailable.status).toBe(502);
    expect(unavailable.code).toBe('server_error');
  });

  it('maps a transport failure to status 0 / network_error with the cause attached', async () => {
    const boom = new Error('ECONNREFUSED');
    const error = await failure(
      client(async () => {
        throw boom;
      }).models.list(),
    );

    expect(error.status).toBe(0);
    expect(error.code).toBe('network_error');
    expect(error.message).toContain('/v1/models');
    expect(error.cause).toBe(boom);
    expect(error.retryable).toBe(true);
  });

  it('maps a body that cannot be read to network_error', async () => {
    const response = {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => {
        throw new Error('terminated');
      },
    } as unknown as Response;

    const error = await failure(client(() => Promise.resolve(response)).models.list());

    expect(error.status).toBe(200);
    expect(error.code).toBe('network_error');
    // No x-request-id on the response: the id the client generated is kept for correlation.
    expect(error.requestId).toMatch(/^req_/);
  });

  it('keeps a flattened { message } body and derives the code from the status', async () => {
    const error = await failure(
      client(stubFetch(() => json({ message: 'Unauthorized', statusCode: 401 }, 401)).fetch).models
        .list(),
    );

    expect(error.status).toBe(401);
    expect(error.code).toBe('unauthorized');
    expect(error.message).toBe('Unauthorized');
    expect(error.retryable).toBe(false);

    // Nest validation pipes answer `{ message: string[] }`: joined, not dropped.
    const invalid = await failure(
      client(stubFetch(() => json({ message: ['model must be a string', 'messages empty'] }, 400)).fetch)
        .models.list(),
    );
    expect(invalid.message).toBe('model must be a string; messages empty');
    expect(invalid.code).toBe('http_400');
  });

  it('maps a non-JSON 2xx body to invalid_response', async () => {
    const error = await failure(
      client(stubFetch(() => new Response('not json', { status: 200 })).fetch).models.list(),
    );

    expect(error.status).toBe(200);
    expect(error.code).toBe('invalid_response');
  });
});
