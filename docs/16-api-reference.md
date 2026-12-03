# 16 — API Reference

**Phase:** P6 Operate · **Audience:** API users · **Owner:** Tech Lead · **Status:** v1.0
**Live Swagger UI:** `/docs` · **Raw document:** `/openapi.json` · **Contract in git:**
`docs/requirements/contracts/openapi.json`

- [← Prev](./15-admin-guide.md) · [Index](./index.md)

The generated document is the source of truth; this page is the readable layer over it, with the
examples, error codes and limits you need in one place. The console has the same reference in-app at
**`#/docs`**, with a search box and an on-this-page navigation.

**Access level.** The reference is role-aware: a signed-out visitor sees only the OpenAI-compatible
surface (`/v1/*`) and the public catalog; a signed-in account additionally sees the console and its
own payment endpoints; operator surfaces (`/admin/*`), infrastructure endpoints (`/metrics`) and the
NowPayments webhook are shown only to an admin. The served Swagger UI and `/openapi.json` expose the
same customer-facing subset — the complete document is committed in git and available to admins at
`/admin/contract`.

---

## 1. Basics

| Item | Value |
|---|---|
| Base URL | `http://localhost:3000` in development; the VM's public URL in production |
| OpenAI-compatible prefix | `/v1` (point any OpenAI SDK's `baseURL` here) |
| Key auth | `Authorization: Bearer sk_ullm_…` on `/v1/*` |
| Console auth | Better Auth session cookie on `/console/*`, `/admin/*`, `/payments/intents` |
| Content type | `application/json`; `text/event-stream` for streaming |
| Request id | `x-request-id` on every response (also in error bodies) |
| Money | Integer micro-USD, 1 USD = 1,000,000; no floats |

**Auth planes are strict.** A session cookie is rejected on `/v1/*`; an API key is rejected on
`/console/*` and `/admin/*`.

### Scopes

| Scope | Endpoints |
|---|---|
| `chat` | `POST /v1/chat/completions`, `POST /console/chat/completions` |
| `embeddings` | `POST /v1/embeddings` |
| `models` | `GET /v1/models` |
| `credits` | `GET /v1/credits/balance` |

---

## 2. Gateway (`/v1`) — bearer key

### 2.1 `POST /v1/chat/completions`

Scope `chat`. Reserves credit, routes to the highest-priority healthy provider, relays the response
and settles the real token cost.

| Field | Type | Notes |
|---|---|---|
| `model` | string | Required alias, e.g. `mock/echo` |
| `messages` | array | `system` / `user` / `assistant` |
| `stream` | boolean | `true` → Server-Sent Events |
| `temperature` | number | 0–2 |
| `top_p` | number | 0–1 |
| `stop` | string \| string[] | Up to 4 sequences |
| `max_tokens` / `max_completion_tokens` | integer | Cap on generated tokens |

```bash
curl -s "$GATEWAY_URL/v1/chat/completions" \
  -H "Authorization: Bearer $GATEWAY_KEY" \
  -H "content-type: application/json" \
  -d '{
        "model": "mock/echo",
        "messages": [{"role": "user", "content": "hello"}],
        "temperature": 0.2,
        "max_completion_tokens": 256
      }'
```

```json
{
  "id": "chatcmpl_01H…",
  "object": "chat.completion",
  "model": "mock/echo",
  "choices": [
    { "index": 0, "message": { "role": "assistant", "content": "hello" }, "finish_reason": "stop" }
  ],
  "usage": { "prompt_tokens": 4, "completion_tokens": 2, "total_tokens": 6 }
}
```

Behaviour worth knowing:

- **Insufficient balance → `402`** and no provider call. The estimate is computed from the request.
- **Failover only before the first token.** After the first byte no retry happens, so streamed text is
  never duplicated.
- **Client disconnect → `499`.** Tokens produced so far are settled; the hold remainder is released.
- **Unknown fields are forwarded** to OpenAI-compatible providers, so vendor-specific options keep
  working.

**Streaming** (`"stream": true`) returns `text/event-stream` chunks in the OpenAI shape, ending with
a gateway frame carrying usage and the charge:

```bash
curl -N -s "$GATEWAY_URL/v1/chat/completions" \
  -H "Authorization: Bearer $GATEWAY_KEY" \
  -H "content-type: application/json" \
  -d '{"model":"mock/echo","stream":true,"messages":[{"role":"user","content":"count to 3"}]}'
```

### 2.2 `POST /v1/embeddings`

Scope `embeddings`. Billed per prompt token. `input` is a string or an array of strings.

```bash
curl -s "$GATEWAY_URL/v1/embeddings" \
  -H "Authorization: Bearer $GATEWAY_KEY" \
  -H "content-type: application/json" \
  -d '{ "model": "mock/echo", "input": ["alpha", "beta"] }'
```

### 2.3 `GET /v1/models`

Scope `models`. Enabled aliases the key may call, in the OpenAI list shape.

### 2.4 `GET /v1/credits/balance`

Scope `credits`. Returns the prepaid balance in integer micro-USD, plus the currently reserved
(in-flight) amount.

---

## 3. Console (`/console`) — session cookie

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/console/me` | Session, role and balance |
| `GET` | `/console/keys` | List keys (prefix, scopes, last use) |
| `POST` | `/console/keys` | Create a key — the secret is returned **once** |
| `DELETE` | `/console/keys/{id}` | Revoke a key (immediate; cache evicted) |
| `GET` | `/console/usage` | Paged usage with lifetime totals; `limit`, `offset`, `from`, `to`, `model` |
| `GET` | `/console/usage/daily` | Zero-filled daily counts and charges (UTC days) |
| `GET` | `/console/invoices` | Recent top-up invoices, newest first |
| `POST` | `/console/chat/completions` | Playground chat, billed to the session user (`stream` supported) |

---

## 4. Admin (`/admin`) — session cookie + `admin` role

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/admin/overview` | Platform counters |
| `GET` | `/admin/contract` | Complete OpenAPI document (operator + infra paths included) |
| `GET`/`POST` | `/admin/providers` | List / register a provider (credentials by env var name) |
| `PATCH` | `/admin/providers/{id}` | Enable/disable or reprioritise |
| `GET` | `/admin/providers/health` | Live health probes |
| `GET`/`POST` | `/admin/models` | List / create aliases |
| `PATCH` | `/admin/models/{id}` | Enable/disable an alias |
| `POST` | `/admin/models/{id}/routes` | Bind an alias to a provider (lower priority tried first) |
| `DELETE` | `/admin/models/{id}/routes/{providerId}` | Remove a binding |
| `GET` | `/admin/models/{id}/pricing` | Append-only pricing history |
| `POST` | `/admin/pricing` | Append a pricing rule |
| `GET`/`PUT` | `/admin/settings` | Margin, rate limits, minimum top-up |
| `GET` | `/admin/users` | Directory with balance, activity and access state |
| `GET` | `/admin/users/{id}` | One user with sessions, keys and recent usage |
| `PATCH` | `/admin/users/{id}` | Change role or disable/re-enable |
| `POST` | `/admin/users/{id}/sessions/revoke` | Sign a user out of the console |
| `GET` | `/admin/users/{id}/ledger` | Balance, recent entries, open holds |
| `POST` | `/admin/users/{id}/adjustments` | Audited credit/debit with a reason |
| `POST` | `/admin/holds/reap` | Release stranded holds |
| `POST` | `/admin/registry/reload` | Reload the catalog into the router |
| `GET` | `/admin/reconciliation` | Internal money-path consistency check |
| `GET` | `/admin/reconciliation/provider` | Provider vs stored-event comparison |

Guard rails: no self-disable or self-demote, the last enabled admin is protected, and every mutation
writes an `audit_log` row. See [15 — Admin Guide](./15-admin-guide.md).

---

## 5. Payments

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/payments/intents` | session cookie | Create a crypto top-up invoice (`{"amountMicro":"5000000"}`) |
| `POST` | `/payments/nowpayments/ipn` | HMAC-SHA512 over the raw body | Provider callback; credited exactly once |

The IPN endpoint is called by NowPayments, not by clients, and sits behind a dedicated per-IP bucket
plus a replay window. Amount mismatches are flagged for review and never credit.

---

## 6. Public and ops

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/public/models` | none | Public catalog with list prices (30 s cache) |
| `GET` | `/healthz` | none | Liveness |
| `GET` | `/readyz` | none | Readiness; DB/Redis reachability and payment environment |
| `GET` | `/metrics` | token when `METRICS_TOKEN` set | Prometheus metrics — restrict at the network layer |

---

## 7. Errors

```json
{
  "error": {
    "code": "insufficient_credits",
    "type": "billing_error",
    "message": "Balance 1200 does not cover the estimated 4100 micro-USD for this request.",
    "request_id": "req_01H…"
  }
}
```

| `code` | HTTP | Retryable | Meaning |
|---|---|---|---|
| `invalid_request` | 400 | no | Malformed body or field value |
| `invalid_api_key` | 401 | no | Missing/unknown/revoked key, or disabled owner |
| `unauthorized` | 401 | no | Session missing/expired, or account disabled |
| `insufficient_credits` | 402 | no | Balance below the estimate |
| `model_not_allowed` | 403 | no | Alias not enabled for the key, or scope missing |
| `forbidden` | 403 | no | Admin role required |
| `rate_limit_exceeded` | 429 | **yes** | Back off using `Retry-After` |
| `client_closed_request` | 499 | no | Client disconnected; partial usage settled |
| `provider_unavailable` | 502 | **yes** | All routes failed before the first token |
| `upstream_timeout` | 503 | **yes** | Provider exceeded the request budget |
| `pricing_not_configured` | 503 | no | Alias has no price rule |
| `payment_signature_invalid` | 401 | no | IPN signature did not verify |
| `internal_error` | 500 | **yes** | Report with the `request_id` |

Error codes are defined once in `packages/contracts/src/errors.ts`.

---

## 8. Rate limits

| Header | Meaning |
|---|---|
| `RateLimit-Limit` / `RateLimit-Remaining` / `RateLimit-Reset` | Sustained per-minute bucket |
| `X-RateLimit-Burst-Limit` / `X-RateLimit-Burst-Remaining` | Short-window burst bucket |
| `Retry-After` | Seconds to wait (on `429`) |

Buckets are per API key for `/v1/*` (defaults 20 burst / 120 per minute), per IP before auth,
per admin session, and per IP for the IPN route. Limits are admin-editable in
`/admin/settings` and can be overridden by environment variables.

**Retry guidance:** retry `429`, `500`, `502`, `503` and network errors with exponential backoff and
full jitter, honouring `Retry-After`; never retry `400`, `401`, `402`, `403`.

---

## 9. SDK

```ts
import { createGatewayClient } from '@gateway/sdk';

const gateway = createGatewayClient({ baseUrl: 'http://localhost:3000', apiKey: process.env.GATEWAY_KEY! });
const completion = await gateway.chat.completions.create({
  model: 'mock/echo',
  messages: [{ role: 'user', content: 'hello' }],
});
const balance = await gateway.credits.balance();
```

Types are generated from the committed contract by `pnpm sdk:generate`; CI fails on drift.

---

## 10. Regenerating and checking

```bash
pnpm openapi        # regenerate docs/requirements/contracts/openapi.json
pnpm sdk:generate   # regenerate packages/sdk types
pnpm verify         # includes the contract drift gate
```

Both the Swagger UI and the generator build the document from `apps/api/src/swagger.ts`, so the
committed contract can never disagree with what `/docs` serves.

[← Prev](./15-admin-guide.md) · [Index](./index.md)
