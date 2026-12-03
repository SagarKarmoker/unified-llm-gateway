# 14 — User Guide

**Phase:** P6 Operate · **Audience:** API users (developers and teams) · **Owner:** Tech Lead
**Status:** v1.0 · **Applies to:** gateway v1.0 (OpenAI-compatible surfaces)

- [← Prev](./13-roadmap.md) · [Index](./index.md) · [Next →](./15-admin-guide.md)

Platform operators should read [15 — Admin Guide](./15-admin-guide.md) instead.

---

## 1. What this gives you

One OpenAI-compatible endpoint that fronts every model alias we offer. You create an account, add
API keys, prepay credit in crypto, and then call the same three surfaces regardless of which
provider is actually behind the alias:

| Surface | Method | Purpose |
|---|---|---|
| `POST /v1/chat/completions` | JSON or SSE | Chat, completions, streaming |
| `POST /v1/embeddings` | JSON | Text embeddings |
| `GET /v1/models` | JSON | Aliases your key may call |

Because the contract matches OpenAI, existing SDKs work by pointing `base_url` at the gateway. The
gateway adds three things the raw providers do not: **prepaid per-token billing**, **automatic
failover**, and **an auditable ledger** that explains every charge.

---

## 2. Five-minute quickstart

### 2.1 Create an account

1. Open the console (`http://localhost:5173` in local development).
2. Choose **Get an API key** → **Create account**.
3. Use an email you control and a password of **at least 12 characters**. Passwords are hashed with
   scrypt; nobody — including operators — can read them back.
4. You land in the workspace. The left sidebar is your navigation for everything below.

You can show or hide the password while typing with the eye button on both the sign-in and sign-up
forms.

### 2.2 Top up credit

Billing is **prepaid**. A request is only started when your balance can cover it.

1. Sidebar → **Credits**.
2. Enter an amount in USD (minimum **$1.00**) and choose **Create invoice**.
3. You are redirected to the NowPayments hosted checkout. Pay with the supported cryptocurrency.
4. The credits appear after the payment provider confirms the transaction on-chain (usually a few
   minutes; it can take longer at peak network load). Each invoice has a status:
   `waiting → confirming → finished` (or `failed` / `expired`).

**Policy:** all top-ups are **final**. There are **no refunds** and **no KYC**; the platform accepts
customers from all countries and does not compute or remit tax. Prices are in USD and shown before
payment.

You can see every invoice you have ever created on the same page, with its status and the credit it
produced.

### 2.3 Create an API key

1. Sidebar → **API keys** → **Create key**.
2. Give it a name that says what it is for (`prod-web`, `staging-batch`, …) and pick scopes.
3. The secret is shown **once**. Copy it immediately and store it in your secret manager.

Keys look like `sk_ullm_…`. Only a scrypt hash is stored, so a lost key cannot be recovered — create
a new one and revoke the old. The key list shows a prefix, the scopes, when it was created and when
it was last used, so you can spot a key that should have been retired.

**Scopes**

| Scope | Grants |
|---|---|
| `chat` | `POST /v1/chat/completions` |
| `embeddings` | `POST /v1/embeddings` |
| `models` | `GET /v1/models`, model discovery |
| `credits` | `GET /v1/credits/balance` |

Grant the narrowest set a service needs. A key without `chat` cannot spend on chat even if the
account has credit.

### 2.4 Make your first call

```bash
export GATEWAY_URL=http://localhost:3000
export GATEWAY_KEY=sk_ullm_...

curl -s "$GATEWAY_URL/v1/chat/completions" \
  -H "Authorization: Bearer $GATEWAY_KEY" \
  -H "content-type: application/json" \
  -d '{
        "model": "mock/echo",
        "messages": [{"role": "user", "content": "hello"}]
      }'
```

Pick a real alias from the public catalog (`#/models`) or `GET /v1/models`; `mock/echo` is the
development echo model.

---

## 3. Talking to the API

### 3.1 Authentication

Send the key as a bearer token on every request:

```
Authorization: Bearer sk_ullm_…
```

A request without a usable key returns `401`. Disabled accounts and revoked keys are rejected the
same way, with a message that says which it is.

Session cookies authenticate the **console** only — they are never accepted on `/v1/*`, and API
keys are never accepted on console or admin routes.

### 3.2 Chat completions

```bash
curl -s "$GATEWAY_URL/v1/chat/completions" \
  -H "Authorization: Bearer $GATEWAY_KEY" \
  -H "content-type: application/json" \
  -d '{
        "model": "mock/echo",
        "messages": [
          {"role": "system", "content": "Answer briefly."},
          {"role": "user", "content": "What is a token bucket?"}
        ],
        "temperature": 0.2,
        "max_tokens": 256
      }'
```

Supported request fields:

| Field | Type | Notes |
|---|---|---|
| `model` | string | Alias, required |
| `messages` | array | `system` / `user` / `assistant` roles |
| `temperature` | number | 0–2 |
| `top_p` | number | 0–1 |
| `stop` | string \| string[] | Up to 4 sequences |
| `max_tokens` | integer | Alias for the legacy cap |
| `max_completion_tokens` | integer | Preferred cap on generated tokens |
| `stream` | boolean | `true` returns Server-Sent Events |

Unknown fields are forwarded to the provider when the provider is OpenAI-compatible, so
provider-specific options keep working. Genuinely malformed input returns `400 invalid_request`
before any credit is reserved.

### 3.3 Streaming

Set `"stream": true`. The response is `text/event-stream` with OpenAI-shaped chunks, and the final
chunk carries the usage and charge for the request:

```bash
curl -N -s "$GATEWAY_URL/v1/chat/completions" \
  -H "Authorization: Bearer $GATEWAY_KEY" \
  -H "content-type: application/json" \
  -d '{"model":"mock/echo","stream":true,"messages":[{"role":"user","content":"count to 3"}]}'
```

Practical notes:

- Failover happens **before the first token**. Once bytes have been sent, the response is never
  retried, so you cannot receive duplicated text.
- If you close the connection early, the gateway settles the tokens produced so far and charges
  them; the request is cancelled upstream, not billed again.
- `stream_options.include_usage` is honoured where the provider supports it; the gateway always
  appends its own final usage frame.

### 3.4 Embeddings

```bash
curl -s "$GATEWAY_URL/v1/embeddings" \
  -H "Authorization: Bearer $GATEWAY_KEY" \
  -H "content-type: application/json" \
  -d '{"model": "mock/echo", "input": ["alpha", "beta"]}'
```

Billed per prompt token (embedding output is free). `input` accepts a string or an array of strings.

### 3.5 Models and balance

```bash
curl -s "$GATEWAY_URL/v1/models"        -H "Authorization: Bearer $GATEWAY_KEY"
curl -s "$GATEWAY_URL/v1/credits/balance" -H "Authorization: Bearer $GATEWAY_KEY"
```

The balance response is in **micro-USD** (1 USD = 1,000,000) and is exact — money is integer
arithmetic end to end, so it never drifts by rounding.

---

## 4. Errors, limits and retries

### 4.1 Error codes

Every error carries a stable machine-readable `code`. Branch on the code, never on the message
text. Response body shape:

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

| `code` | HTTP | Retry? | Meaning and what to do |
|---|---|---|---|
| `invalid_request` | 400 | no | Malformed body, unknown field value, bad stop sequence count |
| `invalid_api_key` | 401 | no | Missing, unknown, revoked key, or disabled account |
| `unauthorized` | 401 | no | Session missing/expired, or account disabled by an administrator |
| `insufficient_credits` | 402 | no | Top up, or lower the estimated cost of the request |
| `model_not_allowed` | 403 | no | Alias not enabled for this account, or key lacks the scope |
| `forbidden` | 403 | no | Admin role required |
| `rate_limit_exceeded` | 429 | **yes** | Back off using `Retry-After` |
| `client_closed_request` | 499 | no | You disconnected; partial usage was settled |
| `provider_unavailable` | 502 | **yes** | Every route for the alias failed; retry with jitter |
| `upstream_timeout` | 503 | **yes** | Provider exceeded the request budget |
| `pricing_not_configured` | 503 | no | Operator must price this alias; report it |
| `payment_signature_invalid` | 401 | no | IPN only — provider signature did not verify |
| `internal_error` | 500 | **yes** | Report with the `request_id` |

Always log `request_id` (also returned in the `x-request-id` header). It ties your failure to the
gateway's spans, logs and the exact ledger entry.

### 4.2 Rate limits

Public routes are limited with token buckets, per API key and per IP. Responses include:

| Header | Meaning |
|---|---|
| `RateLimit-Limit` / `RateLimit-Remaining` / `RateLimit-Reset` | Sustained per-minute bucket |
| `X-RateLimit-Burst-Limit` / `X-RateLimit-Burst-Remaining` | Short-window burst bucket |
| `Retry-After` | Seconds to wait (present on `429`) |

Limits are **per key**, so one noisy service does not throttle its siblings. Operators can raise the
defaults per deployment; ask for a quota bump if you are legitimately bursting.

### 4.3 Recommended retry policy

```
retry on: 429, 502, 503, 500, network errors
do not retry on: 400, 401, 402, 403
backoff: exponential with full jitter, base 500 ms, cap 30 s, honour Retry-After
idempotency: chat requests are not idempotent; on a retry the first attempt may already
             have been billed if it produced tokens (streaming) — check usage
```

Non-streaming failures reserve credit and release it if no tokens were produced, so a failed call
does not silently cost you. Streaming calls settle what was actually generated.

---

## 5. Playground

Sidebar → **Playground** lets you exercise any alias from the console with your session — no API key
needed. Streaming, `temperature`, `top_p`, `stop` and token caps are all editable, and the response
shows the token usage and the exact charge applied to your balance. Conversations are kept locally in
your browser; they are not stored server-side in v1.

**⌘K / Ctrl-K** opens the command palette anywhere in the console: jump to a page, or type a model
name to open its detail page.

The playground is billed exactly like an API call, so treat it as real usage.

---

## 6. Usage and billing

### 6.1 Overview

The landing page of the workspace shows your balance, this month's spend, request count, success
rate, and recent activity.

### 6.2 Usage log

Sidebar → **Usage** lists every metered request with timestamp, alias, provider, prompt and
completion tokens, the amount charged, and the status. Filter by date range or alias, page through
history, and use **Export CSV** for accounting or chargeback.

Charges follow one rule: **cost = provider cost × margin**, computed per request from the
append-only pricing rules in force at that moment. Because pricing is append-only, a historical
invoice or usage row never changes retroactively.

### 6.3 The ledger

Every movement of money is a ledger entry: a hold when a request starts, a settlement (and release
of the remainder) when it finishes, and a credit entry when a payment confirms. Operators can adjust
a balance, but only through an audited entry — there is no way to edit a balance directly.

A shortfall is never silently swallowed: if a request ends up costing more than the hold, the extra
is charged after settlement, and any amount that cannot be collected is flagged for operator review
rather than being capped. Your balance never goes negative.

### 6.4 Pricing

Sidebar → **Models** shows list prices per 1M tokens, **after** platform margin, so what you see is
what you pay. The public price list is also at `#/pricing` without signing in.

---

## 7. Profile and security

Sidebar → the account row at the bottom → **Profile**.

| Section | What you can do |
|---|---|
| Profile | Change your display name; see your email (read-only — contact an operator to change it) |
| Password | Change it (minimum 12 characters). Optionally revoke all *other* sessions at the same time |
| Active sessions | See every signed-in device with its IP and user agent; revoke any single session, or all others |

Recommendations:

- Rotate keys on any suspicion: create the replacement, deploy it, then revoke the old key.
- Use one key per environment — never share a key between production and CI.
- Turn on **revoke other sessions** whenever you change your password.
- An operator can disable an account, which immediately invalidates its sessions and API keys
  without deleting data; re-enabling restores access.

---

## 8. TypeScript SDK

`packages/sdk` ships generated types plus a dependency-free client:

```ts
import { createGatewayClient } from '@gateway/sdk';

const gateway = createGatewayClient({
  baseUrl: 'http://localhost:3000',
  apiKey: process.env.GATEWAY_KEY!,
});

const completion = await gateway.chat.completions.create({
  model: 'mock/echo',
  messages: [{ role: 'user', content: 'hello' }],
});

const balance = await gateway.credits.balance();
```

Existing OpenAI SDKs also work:

```ts
import OpenAI from 'openai';

const client = new OpenAI({ baseURL: 'http://localhost:3000/v1', apiKey: process.env.GATEWAY_KEY });
```

---

## 9. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `401 invalid_api_key` | Key revoked, typo, or account disabled | Re-copy the key; check for a stale deploy; ask an operator |
| `402 insufficient_credits` | Balance below the estimate | Top up, or reduce `max_completion_tokens` |
| `403 model_not_allowed` | Key lacks `chat`, or alias not enabled | Re-issue the key with the scope, or pick another alias |
| `429` | Burst or sustained limit hit | Back off with `Retry-After`; ask for a quota bump |
| `502 provider_unavailable` | All routes for the alias failing | Retry; check `#/models` provider health; report the alias |
| `503 pricing_not_configured` | Alias exists without a price rule | Report the alias; do not retry in a loop |
| Credits not appearing | Payment still confirming, or wrong amount sent | Check the invoice status; contact an operator with the invoice id |
| Streaming stops mid-answer | Provider dropped, or you disconnected | Retry the whole request; partial usage was settled, not double-charged |

When you contact support, include: `request_id`, alias, timestamp with timezone, and the `code`.

---

## 10. Where to go next

- [15 — Admin Guide](./15-admin-guide.md) — running the platform
- [16 — API Reference](./16-api-reference.md) — every endpoint, error code and limit (also at `#/docs`)
- [10 — Payments](./10-payments.md) — how top-ups are verified and reconciled
- [07 — Testing](./07-testing.md) — what is guaranteed by automated suites
- [09 — Operations](./09-operations.md) — SLOs and incident process
- OpenAPI contract: `docs/requirements/contracts/openapi.json`, browsable at `/docs` when the API runs

[← Prev](./13-roadmap.md) · [Index](./index.md) · [Next →](./15-admin-guide.md)
