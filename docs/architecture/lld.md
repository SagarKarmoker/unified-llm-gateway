# Low-Level Design (LLD)

**Phase:** P2 · **Owner:** Tech Lead · **Status:** v1.0
Companion: [HLD](./hld.md) · [Domain model](./domain-model.md) · [ERD](./erd.md) ·
[Index](../index.md)

- [← Prev](./domain-model.md) · [Index](../index.md) · [Next →](./erd.md)

---

## 1. Module map

```
apps/api/src
  main.ts            bootstrap, raw-body mount for the IPN, swagger
  app.module.ts      DI wiring; no business logic
  common/            error mapper, request id, pagination, clock
  auth/              Better Auth mount, SessionGuard, roles, disabled check
  keys/              API-key CRUD, ApiKeyGuard, API_KEY_CLOCK token
  ratelimit/         RateLimitGuard, bucket naming, headers
  gateway/           /v1 controllers; router, metering, streaming relay
  console/           /console: me, keys, usage, invoices, playground chat
  admin/             /admin: users, settings, providers, models, pricing, recon
  credits/           balance endpoint
  payments/          intent creation + IPN ingress
  public/            /public/models catalog
  providers/         registry bootstrap from the DB, health/breaker endpoints
  observability/     span middleware, metrics endpoint, http_spans logging
```

Packages are dependency-light on purpose: `contracts` and `ledger` have no NestJS dependency, so
they are unit-testable and reusable by the worker.

---

## 2. Guard chain

```
/v1/*        ApiKeyGuard → RateLimitGuard (key bucket) → scope check → controller
/console/*   SessionGuard → RateLimitGuard (session bucket) → controller
/admin/*     SessionGuard → AdminGuard → RateLimitGuard (admin bucket) → controller
/payments/nowpayments/ipn   RawBody → IpnIpLimit (fail-open) → signature verify → controller
```

Ordering rules learned the hard way:

- The IPN route is mounted with `express.raw` **before** `express.json`; a parsed body cannot be
  re-serialised byte-for-byte, and the HMAC is over the raw bytes.
- `ApiKeyGuard` takes its clock through the optional `API_KEY_CLOCK` token, not a defaulted
  constructor parameter — a defaulted parameter stops Nest resolving the provider (regression
  covered by a test).
- The admin bucket is applied *after* the role check so unauthenticated traffic cannot consume an
  admin's budget.
- The IPN IP bucket **fails open** on Redis errors: a cache outage must not stop revenue.

## 3. API-key verification

```
sk_ullm_<prefix>_<secret>  →  scrypt(secret, salt)  ==  api_keys.key_hash
```

- Lookup by `prefix` (indexed, unique), then constant-time compare of the derived key.
- Result cached in Redis for 60 s; a cache hit still fires a throttled `last_used_at` touch.
- Revocation and user-disable evict the cache entry (`invalidateUser`) so the effect is immediate.
- The verify query joins `"user"` and rejects a disabled owner.

## 4. Routing and failover

```
resolve(alias):
  routes = enabled routes for alias ordered by priority asc
  candidates = routes whose provider is enabled and breaker is closed
  price = newest pricing rule with effective_from <= now
  if no routes or no price → error (model_not_allowed / pricing_not_configured)

attempt(candidates):
  for route in candidates:
      try provider.complete(...)
      on failure before first token → record breaker failure, continue
      on success → record breaker success, return
  return provider_unavailable
```

Once the relay has written the first byte, no retry happens — the response can never contain
duplicated text. Breaker state is per-process with a cooldown ([TD-14](../operations/tech-debt.md)).

## 5. Billing transaction

`PostgresLedger` does all money movement inside one transaction with `SELECT ... FOR UPDATE` on the
account row:

| Operation | SQL shape |
|---|---|
| `reserve` | lock account; assert `available >= amount`; `available -= amount`, `reserved += amount`; insert `reserve` entry + hold row |
| `settle` | lock account; `reserved -= hold`, `available -= actual`; insert `debit` entry (`ref = requestId`); `release` entry for `hold - actual`; mark hold settled |
| `release` | lock account; move the hold back to `available`; insert `release` entry |
| `credit` | lock account; `available += amount`; insert `credit` entry (`ref = paymentId`) |
| `charge` | lock account; `available -= amount` (clamped check); insert `debit` entry (`ref = requestId:overage`); flag `overage_uncovered` if it cannot be collected |
| `adjust` | lock account; unsigned delta; insert entry with the admin reason |

Idempotency comes from the unique `(user_id, kind, ref)` index: a retried `credit` or `settle`
conflicts and is treated as already applied. Balances are never written outside this class.

## 6. Metering

Token counts come from the provider's `usage` block when present, otherwise from the shared estimator
(`packages/providers/src/token-estimate.ts`, with `TOKEN_CHARS_PER_TOKEN_<ID>` per-adapter override).
Cost is `tokens/1000 × rate` with integer rounding, then margin is applied as
`cost × (1 + marginBps/10000)` with a defined rounding rule. The usage row stores the charged amount,
the price applied and the serving provider, keyed uniquely by `request_id`, so metering is idempotent.

## 7. Streaming relay

- The provider's SSE stream is parsed incrementally; chunk ids are re-emitted (provider ids dropped,
  [TD-12](../operations/tech-debt.md)).
- A final frame carries the gateway usage and charge.
- Client disconnect raises `client_closed_request`: the upstream request is aborted, the tokens
  produced so far are settled, and the remainder of the hold is released.
- Backpressure is honoured by writing only when the socket's buffer drains; per-key concurrency is
  capped.

## 8. Payments

1. `POST /payments/intents` inserts a `pending` intent and asks the provider for an invoice.
2. The IPN handler verifies HMAC-SHA512, rejects timestamps older than `ipnMaxAgeSeconds`, stores the
   raw event, then in one transaction marks the intent `finished` and credits the ledger.
3. Duplicate events are stored and ignored for crediting; amount mismatches set a review flag and do
   **not** credit.
4. `payments.expire` (worker) closes stale intents; provider reconciliation compares provider state
   with our ledger and skips synthetic ids.

## 9. Rate limiting

`packages/ratelimit` implements a token bucket in Redis via a Lua script (atomic refill + take) with
a separate burst bucket. Bucket keys:

| Bucket | Key | Default |
|---|---|---|
| API key | `rl:key:<apiKeyId>` | 20 burst / 120 per min |
| IP (pre-auth) | `rl:ip:<ip>` | 120 / 600 |
| Admin session | `rl:admin:<userId>` | 30 / 120 |
| IPN IP | `rl:ipn:<ip>` | 30 / 60 |

Headers: `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` (sustained per minute) and
`X-RateLimit-Burst-Limit`, `X-RateLimit-Burst-Remaining`; `Retry-After` on 429. Limits are read from
`platform_settings` with env override; invalid env values are ignored with a warning, never clamped.

## 10. Errors

`packages/contracts/src/errors.ts` is the single source of truth: code → HTTP status, OpenAI-style
`type`, retryable flag. The API has one exception filter that maps a domain error to that shape and
always attaches `request_id`. Unknown errors become `internal_error` with the detail logged, never
returned.

## 11. Configuration

`packages/config` validates the environment at boot and fails fast with the offending field named.
Empty-string placeholders are treated as unset so a copied `.env.example` boots in mock mode.
Runtime-tunable values (margin, limits, min top-up, IPN window) live in `platform_settings` with an
env override layer, so they can change without a restart.

## 12. Tests

| Layer | Location | What it proves |
|---|---|---|
| Contract unit | `packages/*/src/*.test.ts` | Money arithmetic, error map, estimator, signatures |
| Ledger contract suite | `packages/ledger/src/{ledger,postgres-ledger}.test.ts` | Same suite for memory and Postgres; 20-way concurrency; DB constraints |
| API unit + integration | `apps/api/src/**/*.test.ts` | Guards, controllers, router, metering, IPN replay |
| Web unit | `apps/web/src/**/*.test.ts` | CSV, scene math, formatting |
| End-to-end | `scripts/smoke.sh`, `scripts/smoke-payments.sh` | Signup → key → billed chat → stream → revoke; intent → IPN → credit |
| Performance | `scripts/bench.mjs` | p97.5 budget gate on the billed path |
