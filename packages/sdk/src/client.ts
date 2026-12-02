import { GatewayApiError } from './errors';
import type { components } from './schema';

/**
 * Typed, dependency-free client for the Unified LLM Gateway HTTP API.
 *
 * The request bodies are the generated contract types (`components.schemas`); the response shapes
 * are declared here because the committed OpenAPI document describes responses by description only
 * (see `docs/requirements/contracts/openapi.json`). Every value below mirrors what
 * `apps/api/src/**` actually serializes, and `client.test.ts` pins it.
 *
 * Runtime surface: `fetch`, `JSON`, and nothing else — so the same code runs in Node 20+ and in a
 * browser with no polyfill and no bundle cost beyond the wrapper itself.
 */

type Schemas = components['schemas'];

/** One message of a chat request. Identical to the generated contract type. */
export type ChatMessage = Schemas['ChatMessageDto'];

/**
 * `POST /v1/chat/completions` body.
 *
 * `stream` is narrowed to `false`: this client speaks JSON, and the SSE path is a different
 * consumption model (an `AsyncIterable` of deltas) that a one-shot `await` would silently break.
 * Use a streaming client for that; here it is a compile-time error instead of a runtime surprise.
 */
export type ChatCompletionRequest = Omit<Schemas['ChatCompletionDto'], 'stream'> & {
  stream?: false;
};

/** `POST /v1/embeddings` body — a single string or up to 2048 strings. */
export type EmbeddingsRequest = Schemas['EmbeddingsDto'];

/** OpenAI-compatible model card from `GET /v1/models`. */
export interface ModelCard {
  readonly id: string;
  readonly object: 'model';
  /** Provider id that serves the model (`owned_by` in OpenAI's shape). */
  readonly owned_by: string;
}

/** `GET /v1/models` — OpenAI-compatible list envelope. */
export interface ModelList {
  readonly object: 'list';
  readonly data: ModelCard[];
}

/**
 * `GET /v1/credits/balance`. Micro-USD amounts are strings on purpose: they exceed the range a
 * JavaScript number can hold exactly, so parse them as `BigInt` (or keep them as strings).
 */
export interface CreditBalance {
  readonly availableMicro: string;
  readonly reservedMicro: string;
  readonly availableUsd: string;
}

export interface ChatCompletionUsage {
  readonly prompt_tokens: number;
  readonly completion_tokens: number;
  readonly total_tokens: number;
}

export interface ChatCompletionChoice {
  readonly index: number;
  readonly message: { readonly role: 'assistant'; readonly content: string };
  readonly finish_reason: string | null;
}

/** Billing metadata the gateway adds to every billed response. */
export interface GatewayCharge {
  /** Correlates the response with `usage_records.request_id` and the ledger. */
  readonly request_id: string;
  /** Amount actually charged, in micro-USD, as a string. */
  readonly charged_micro: string;
}

export interface ChatCompletionResponse {
  readonly id: string;
  readonly object: 'chat.completion';
  /** Unix seconds. */
  readonly created: number;
  readonly model: string;
  readonly choices: ChatCompletionChoice[];
  readonly usage: ChatCompletionUsage;
  readonly gateway: GatewayCharge;
}

export interface EmbeddingItem {
  readonly object: 'embedding';
  readonly index: number;
  readonly embedding: number[];
}

export interface EmbeddingsUsage {
  readonly prompt_tokens: number;
  readonly total_tokens: number;
}

export interface EmbeddingsResponse {
  readonly object: 'list';
  readonly data: EmbeddingItem[];
  readonly model: string;
  readonly usage: EmbeddingsUsage;
  readonly gateway: GatewayCharge;
}

/** The `fetch` implementation the client uses. Injected in tests; `globalThis.fetch` otherwise. */
export type GatewayFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface GatewayClientOptions {
  /** Gateway origin, e.g. `http://localhost:3000` or `https://api.example.com`. A trailing `/` is fine. */
  readonly baseUrl: string;
  /** `sk_ullm_...` key created in the console. Sent as `authorization: Bearer <key>`. */
  readonly apiKey: string;
  /** Override the HTTP layer (tests, custom agents, instrumented fetch). Defaults to global `fetch`. */
  readonly fetch?: GatewayFetch;
}

export interface ChatCompletionsResource {
  /** `POST /v1/chat/completions` with `stream: false` — billed per token, returns the full message. */
  create(request: ChatCompletionRequest): Promise<ChatCompletionResponse>;
}

export interface EmbeddingsResource {
  /** `POST /v1/embeddings` — billed per prompt token. */
  create(request: EmbeddingsRequest): Promise<EmbeddingsResponse>;
}

export interface ModelsResource {
  /** `GET /v1/models` — the aliases this key may call. */
  list(): Promise<ModelList>;
}

export interface CreditsResource {
  /** `GET /v1/credits/balance` — the balance of the key owner. */
  balance(): Promise<CreditBalance>;
}

export interface GatewayClient {
  readonly chat: { readonly completions: ChatCompletionsResource };
  readonly embeddings: EmbeddingsResource;
  readonly models: ModelsResource;
  readonly credits: CreditsResource;
}

/** 429 without a body code is still a rate limit, not a generic HTTP failure. */
function statusCode(status: number): string {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server_error';
  return `http_${status}`;
}

function requestIdForLog(): string {
  const webCrypto = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (typeof webCrypto?.randomUUID === 'function') return `req_${webCrypto.randomUUID()}`;
  // Older runtimes without crypto.randomUUID: the id only needs to be unique enough to correlate.
  return `req_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;
}

/** A message is either a string, or the `string[]` Nest validation pipes produce. */
function readMessage(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    const parts = value.filter((part): part is string => typeof part === 'string');
    return parts.length > 0 ? parts.join('; ') : undefined;
  }
  return undefined;
}

/** Parse `{ error: { code, message, details } }`, falling back to the HTTP status. */
function errorFromResponse(status: number, requestId: string | undefined, raw: string): GatewayApiError {
  const fallback = new GatewayApiError({
    status,
    code: statusCode(status),
    message: `Gateway request failed with status ${status}`,
    requestId,
  });

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // A proxy 502 or an HTML error page: keep the status, nothing to extract.
    return fallback;
  }

  // The gateway's own envelope, and the flattened `{ message }` shape Nest produces for pipes.
  const root = asRecord(parsed);
  const error = asRecord(root?.['error']);
  const message = readMessage(error?.['message']) ?? readMessage(root?.['message']);
  const code = typeof error?.['code'] === 'string' ? error['code'] : undefined;
  const details = asRecord(error?.['details']);

  if (message === undefined && code === undefined) return fallback;

  return new GatewayApiError({
    status,
    code: code ?? fallback.code,
    message: message ?? fallback.message,
    details,
    requestId,
  });
}

function parseBody<T>(status: number, requestId: string | undefined, raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch (cause) {
    throw new GatewayApiError({
      status,
      code: 'invalid_response',
      message: 'Gateway returned a body that is not JSON',
      requestId,
      cause,
    });
  }
}

/**
 * Create a client bound to one gateway origin and one API key.
 *
 * ```ts
 * const gateway = createGatewayClient({ baseUrl: 'http://localhost:3000', apiKey: process.env.GATEWAY_KEY! });
 * const completion = await gateway.chat.completions.create({ model: 'mock/echo', messages: [...] });
 * ```
 */
export function createGatewayClient(options: GatewayClientOptions): GatewayClient {
  const baseUrl = options.baseUrl;
  if (typeof baseUrl !== 'string' || baseUrl.trim() === '') {
    throw new TypeError('createGatewayClient: baseUrl is required');
  }
  if (typeof options.apiKey !== 'string' || options.apiKey.trim() === '') {
    throw new TypeError('createGatewayClient: apiKey is required');
  }

  const root = baseUrl.trim().replace(/\/+$/, '');
  const apiKey = options.apiKey;
  const doFetch: GatewayFetch = options.fetch ?? ((url, init) => globalThis.fetch(url, init));

  async function send<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const requestId = requestIdForLog();
    const headers: Record<string, string> = {
      authorization: `Bearer ${apiKey}`,
      accept: 'application/json',
      // Required by the contract on the billed POSTs, generated for every call so a failure in
      // the logs can be matched to the request that produced it.
      'x-request-id': requestId,
    };
    if (body !== undefined) headers['content-type'] = 'application/json';

    let response: Response;
    try {
      response = await doFetch(`${root}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (cause) {
      throw new GatewayApiError({
        status: 0,
        code: 'network_error',
        message: `Could not reach the gateway at ${root}${path}`,
        requestId,
        cause,
      });
    }

    const echoed = response.headers?.get?.('x-request-id') ?? requestId;

    let raw: string;
    try {
      raw = await response.text();
    } catch (cause) {
      throw new GatewayApiError({
        status: response.status,
        code: 'network_error',
        message: 'Gateway response body could not be read',
        requestId: echoed,
        cause,
      });
    }

    if (!response.ok) throw errorFromResponse(response.status, echoed, raw);
    return parseBody<T>(response.status, echoed, raw);
  }

  return {
    chat: {
      completions: {
        create(body: ChatCompletionRequest): Promise<ChatCompletionResponse> {
          if ((body as { stream?: unknown }).stream === true) {
            throw new TypeError(
              '@gateway/sdk does not support streaming; call POST /v1/chat/completions with ' +
                'stream=false, or use an SSE client',
            );
          }
          return send<ChatCompletionResponse>('POST', '/v1/chat/completions', body);
        },
      },
    },
    embeddings: {
      create(body: EmbeddingsRequest): Promise<EmbeddingsResponse> {
        return send<EmbeddingsResponse>('POST', '/v1/embeddings', body);
      },
    },
    models: {
      list(): Promise<ModelList> {
        return send<ModelList>('GET', '/v1/models');
      },
    },
    credits: {
      balance(): Promise<CreditBalance> {
        return send<CreditBalance>('GET', '/v1/credits/balance');
      },
    },
  };
}
