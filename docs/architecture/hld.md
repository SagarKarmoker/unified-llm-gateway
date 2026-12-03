# High-Level Design (HLD)

**Phase:** P2 · **Owner:** Tech Lead · **Status:** v1.0
Companion: [LLD](./lld.md) · [Domain model](./domain-model.md) · [ERD](./erd.md) ·
[Threat model](./threat-model.md) · [05 — Design](../05-design.md) · [Index](../index.md)

- [Index](../index.md) · [Next →](./lld.md)

---

## 1. Context

```
   API clients (SDK, curl, OpenAI SDK)          Browsers
              │  bearer sk_ullm_…                 │ session cookie
              ▼                                   ▼
        ┌───────────────────────────────────────────────┐
        │            apps/api  (NestJS, 1 process)      │
        └───┬───────────────┬───────────────┬───────────┘
            │               │               │
     ┌──────▼─────┐  ┌──────▼─────┐  ┌──────▼──────────┐
     │ PostgreSQL │  │   Redis    │  │ LLM providers   │
     │ ledger,    │  │ buckets,   │  │ (OpenAI-compat, │
     │ catalog,   │  │ caches,    │  │  mock)          │
     │ auth, usage│  │ sessions   │  └─────────────────┘
     └────────────┘  └────────────┘
            ▲               ▲
            │               │
    ┌───────┴───────────────┴───────────────────────┐
    │ apps/worker: hold reaper, reconciliation,     │
    │ intent expiry, rollups (no HTTP)              │
    └───────────────────────────────────────────────┘
                      ▲
         NowPayments IPN (HTTPS, HMAC-SHA512)
```

`apps/web` is a static Vite + React SPA served by the same origin; it holds no secrets and talks to
the API with a session cookie.

## 2. Components

| Component | Package / path | Responsibility |
|---|---|---|
| HTTP surface | `apps/api` | Routing, guards, DTO validation, OpenAPI |
| Gateway plane | `apps/api/src/gateway` | `/v1/*`: alias resolution, failover, streaming relay, metering |
| Console plane | `apps/api/src/console` | `/console/*`: session-scoped account, keys, usage, playground |
| Admin plane | `apps/api/src/admin` | `/admin/*`: catalog, pricing, settings, users, reconciliation |
| Identity | `packages/auth` | Better Auth wiring, API-key lifecycle, scrypt hashing, verify cache |
| Ledger | `packages/ledger` | Money port, in-memory reference impl, holds/settle/charge semantics |
| Persistence | `packages/db` | Drizzle schema, migrations, `PostgresLedger`, row locking |
| Providers | `packages/providers` | `LlmProvider` port, adapters, registry, token estimator, error mapping |
| Payments | `packages/payments` | NowPayments/mock providers, IPN signature verify, intent lifecycle |
| Rate limiting | `packages/ratelimit` | Redis token buckets (per key, per IP, admin, IPN) |
| Ops | `packages/ops` | Hold reaper, internal + provider reconciliation |
| Observability | `packages/observability` | Prometheus registry, span context, redaction, JSON logger |
| Contracts | `packages/contracts` | Money arithmetic, error taxonomy, chat/embedding schemas |
| SDK | `packages/sdk` | Generated types + dependency-free client |
| Console | `apps/web` | Public pages, workspace, admin surfaces |
| Worker | `apps/worker` | Scheduled jobs, no HTTP listener |

## 3. Planes and trust boundaries

| Plane | Auth | Tenant scope |
|---|---|---|
| `/v1/*` | Bearer API key (scrypt verify, scope check) | The key's owner |
| `/console/*` | Session cookie (Better Auth) | The session's user |
| `/admin/*` | Session cookie + `role = 'admin'` | Platform |
| `/payments/nowpayments/ipn` | HMAC-SHA512 over the raw body | Provider |
| `/public/*` | None | Public catalog only (no keys, no balances) |

Controllers are never shared between planes; a route belongs to exactly one plane and one guard
set. Session cookies are rejected on `/v1/*`, and API keys are rejected on `/console/*` and
`/admin/*`.

## 4. Request path (billed chat)

1. **Guard** — authenticate, resolve user, enforce scopes.
2. **Throttle** — token bucket per key (and per IP pre-auth); 429 with `RateLimit-*` headers.
3. **Validate** — DTO validation against the shared contract.
4. **Resolve** — alias → enabled routes ordered by `model_routes.priority`, price rule lookup.
5. **Estimate + hold** — estimate tokens/cost, reserve from the ledger (a hold). No balance, no call.
6. **Attempt** — call the provider in priority order; breaker skips unhealthy ones; failover only
   before the first token.
7. **Stream or buffer** — relay SSE as it arrives, or buffer the JSON body.
8. **Settle** — meter real tokens, charge, release the remainder, write the usage record.
9. **Respond** — always return `x-request-id`; on error return a stable code.

## 5. Data ownership

| Store | Owns | Never holds |
|---|---|---|
| PostgreSQL | Balance truth, ledger entries, holds, catalog, pricing, usage, auth, audit | Provider API keys (env/secret store only) |
| Redis | Rate-limit buckets, API-key verify cache, settings cache, provider health | Money truth, tokens, prompts |
| Logs | Structured events with `request_id` | Prompts, completions, keys, emails in clear |

Redis is disposable: losing it degrades throttling and caching, never correctness of money.

## 6. Deployment

Single 4 GB VM, compose-managed (ADR-0007): `api`, `worker`, `web`, `postgres`, `redis`, fronted by
a TLS reverse proxy. Only the proxy is publicly reachable; `/metrics` is network-restricted. Postgres
and Redis are never exposed publicly. Rollback is the previous image tag; migrations are forward-only.

## 7. Scaling path

| Pressure | First move | Later |
|---|---|---|
| CPU on the API | More replicas behind the proxy | Split the gateway and console processes |
| Streaming memory | Lower per-key concurrency | Dedicated streaming workers |
| Postgres writes | Batch usage inserts; partition `usage_records` by month | Managed Postgres with read replicas for analytics |
| Breaker/settings fan-out | Move breaker state and settings to Redis (TD-14, TD-28) | Service split with a message bus |
| Provider spread | More routes per alias | Regional provider selection |

## 8. Related

- Low-level detail: [LLD](./lld.md)
- Aggregates and invariants: [Domain model](./domain-model.md)
- Tables and constraints: [ERD](./erd.md)
- Threats and controls: [Threat model](./threat-model.md)
- Decisions: [`docs/adr/`](../adr/)
