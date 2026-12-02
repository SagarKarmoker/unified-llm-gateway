# @gateway/sdk

Typed TypeScript client and generated contract types for the Unified LLM Gateway.

- **Contract types** — `paths`, `components`, `operations` generated from
  [`docs/requirements/contracts/openapi.json`](../../docs/requirements/contracts/openapi.json), the
  same document the API publishes at `/openapi.json`.
- **Client** — `createGatewayClient` covers `chat.completions.create`, `embeddings.create`,
  `models.list` and `credits.balance`. No runtime dependencies: it needs `fetch` and `JSON` only, so
  it runs unchanged on Node 20+ and in a browser.

## Quick start

```ts
import { createGatewayClient, GatewayApiError } from '@gateway/sdk';

const gateway = createGatewayClient({
  baseUrl: 'http://localhost:3000', // or https://api.example.com
  apiKey: process.env.GATEWAY_API_KEY!, // sk_ullm_... from the console
});

const completion = await gateway.chat.completions.create({
  model: 'mock/echo',
  messages: [{ role: 'user', content: 'hello' }],
});
console.log(completion.choices[0]?.message.content);
// completion.gateway.charged_micro is what the ledger actually charged, in micro-USD
```

## Surface

```ts
const gateway = createGatewayClient({ baseUrl, apiKey, fetch? });

await gateway.chat.completions.create({ model, messages, temperature?, max_tokens?, user? });
await gateway.embeddings.create({ model, input });            // input: string | string[]
await gateway.models.list();                                  // { object: 'list', data: ModelCard[] }
await gateway.credits.balance();                              // { availableMicro, reservedMicro, availableUsd }
```

| Call | HTTP | Billed |
|---|---|---|
| `chat.completions.create` | `POST /v1/chat/completions` | per token; response carries `gateway.charged_micro` |
| `embeddings.create` | `POST /v1/embeddings` | per prompt token |
| `models.list` | `GET /v1/models` | no |
| `credits.balance` | `GET /v1/credits/balance` | no |

Request bodies reuse the generated contract types (`ChatCompletionDto`, `EmbeddingsDto`), so a
contract change shows up as a compile error in your call site after `pnpm sdk:generate`.

**Streaming is not supported.** `stream` is typed as `false` and `stream: true` throws at runtime.
An SSE response is an `AsyncIterable` of deltas, not a single JSON body — use a streaming client
rather than silently truncating a completion.

**Money is strings.** `availableMicro`, `reservedMicro` and `charged_micro` are decimal strings: they
exceed `Number.MAX_SAFE_INTEGER` at scale, so parse with `BigInt` when you do arithmetic. Never send
a float back to the API.

## Errors

Every failure is a `GatewayApiError` — non-2xx, non-JSON body, or transport failure:

```ts
import { GatewayApiError, isGatewayApiError } from '@gateway/sdk';

try {
  await gateway.chat.completions.create({ model: 'gpt-4o-mini', messages });
} catch (error) {
  if (isGatewayApiError(error)) {
    error.status;      // 402, or 0 when no response arrived
    error.code;        // 'insufficient_credits' | 'rate_limited' | 'network_error' | ...
    error.message;     // from the API's { error: { code, message } } envelope
    error.requestId;   // x-request-id, for support and log correlation
    error.details;     // error.details when the API sent it
    error.retryable;   // true for 429, 5xx and transport failures
  }
}
```

Codes come from the API, not this package, so the money path stays readable from the client:
`insufficient_credits`, `rate_limited`, `invalid_request`, `api_key_invalid`, `provider_unavailable`,
… When the body is missing or unparseable the client synthesizes `rate_limited`, `server_error`,
`unauthorized`, `http_<status>`, or `invalid_response` for a 2xx that is not JSON.

## Injecting a fetch

```ts
const gateway = createGatewayClient({
  baseUrl,
  apiKey,
  fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }),
});
```

Useful for timeouts, retries, tracing, or Cloudflare Workers/edge runtimes with a patched fetch.

## Generate

```bash
pnpm sdk:generate
```

This runs `openapi-typescript` inside this package and rewrites `src/schema.d.ts` from the committed
OpenAPI document. The output is committed, so a contract change shows up as a reviewable diff
instead of appearing at build time. CI fails if the API's generated document drifts from the
committed one.

## Test

```bash
pnpm --filter @gateway/sdk typecheck
pnpm --filter @gateway/sdk test   # stubbed fetch: URLs, auth header, body, parsing, error mapping
```

The package is private to the workspace (`"private": true`); it is not published to a registry.
