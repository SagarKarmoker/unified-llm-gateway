# 05 — Design (P2)

**Phase:** P2 · **Owner:** Tech Lead · **Entry:** backlog Ready

- [← Prev](./04-requirements.md) · [Index](./index.md) · [Next →](./06-build.md)

---

## 1. Target topology

```
                        ┌──────────────────────────────┐
 Browser / CLI / SDK ──▶│  apps/web (Vite + React SPA) │
                        └───────────────┬──────────────┘
                                        │
                        ┌───────────────▼──────────────┐
 API clients ──────────▶│  apps/api (NestJS)           │
   /v1/*                │  guard → throttle → route    │
                        │  → meter → ledger → respond  │
                        └───┬───────────┬───────────┬──┘
                            │           │           │
                  ┌─────────▼──┐  ┌─────▼─────┐ ┌───▼─────────────┐
                  │ PostgreSQL │  │  Redis    │ │ Provider adapters│
                  │ ledger,    │  │ cache,    │ │ OpenAI/Anthropic/│
                  │ users, keys│  │ rate lim, │ │ Gemini/mock      │
                  └────────────┘  │ streams   │ └──────────────────┘
                                  └───────────┘
                        ┌──────────────────────────────┐
                        │ apps/worker: IPN reconcile,  │
                        │ usage rollups, health probes │
                        └──────────────────────────────┘
```

Two entry planes share one NestJS application: `/v1/*` (API-key auth) and `/console/*` +
`/admin/*` (session auth, role guard). They never share a controller.

**Console surface map** (Vite + React SPA, ADR-0011; the browser talks to the API with a session
cookie and gets no provider secrets):

| Shell | Routes | Notes |
|---|---|---|
| Public | `#/`, `#/models`, `#/models/<alias>`, `#/pricing`, `#/signin`, `#/signup` | No palette trigger on `#/`; `⌘K` palette available everywhere |
| Workspace | `#/overview`, `#/playground`, `#/models`, `#/keys`, `#/credits`, `#/usage`, `#/profile`, `#/pricing` | Persistent left sidebar (248 px) + slim contextual topbar |
| Admin | `#/admin/users`, `#/admin/settings`, `#/admin/providers`, `#/admin/models`, `#/admin/reconciliation` | Rendered only when `role = 'admin'` |

Playground chat posts to `POST /console/chat/completions`, which reuses the same ledger path as
`/v1/chat/completions` with `apiKeyId: 'console'` — the playground is billed, never free. Streaming,
usage and the applied charge are shown to the user. Design language and measured reference notes:
`docs/design/reference-notes.md`.

---

## 2. Monorepo layout (pnpm workspaces)

```
apps/
  api/            NestJS HTTP: public /v1, console API, admin API
  worker/         NestJS standalone: queues, cron, reconcilers
  web/            Console (user + admin)
packages/
  contracts/      Zod/class-validator schemas + generated OpenAPI types (single source of truth)
  db/             Prisma (or Drizzle) schema, migrations, repositories
  auth/           Better Auth config, adapters, guards
  providers/      Provider adapter interface + implementations
  ledger/         Domain logic: accounts, entries, invariants
  observability/  Logger, metrics, tracing bootstrap
  config/         Typed env schema (fail-fast), feature flags
  sdk-js/         Optional thin TS client generated from OpenAPI
infra/
  docker/compose/ docker-compose.yml, .env.example
  migrations/     SQL for non-ORM objects (ledger constraints, triggers)
docs/             index.md + numbered process docs + artifact folders
```

Dependency direction: `apps/* → packages/*`, never the reverse, never app → app. `packages/ledger`
and `packages/providers` have **no** dependency on NestJS HTTP concerns.

---

## 3. SOLID applied (mandatory design rules)

| Principle | Concrete rule in this codebase |
|---|---|
| **S**RP | `RouterService` routes; `MeteringService` meters; `LedgerService` moves money; `PaymentService` owns NowPayments. No service touches two concerns. |
| **O**CP | New provider = new `LlmProvider` implementation + registry entry. Router, metering, and API layer are untouched. New payment provider = new `PaymentProvider` impl. |
| **L**SP | Every adapter returns the same normalized `CompletionResult`/`StreamChunk`; no adapter may throw provider-specific errors past the boundary (map to `GatewayError`). |
| **I**SP | Split ports: `ChatPort`, `EmbeddingsPort`, `StreamPort`, `ProviderHealthPort`. A provider that cannot stream does not implement `StreamPort`. |
| **D**IP | Application layer depends on interfaces (`LedgerPort`, `ProviderRegistryPort`, `PaymentProviderPort`) injected via Nest tokens. Tests inject fakes — no network in unit tests. |

---

## 4. Domain contracts

```ts
// packages/providers
interface LlmProvider {
  readonly id: string;
  supports(modelId: string): boolean;
  chat(req: ChatRequest, signal: AbortSignal): Promise<NormalizedCompletion>;
  streamChat(req: ChatRequest, signal: AbortSignal): AsyncIterable<NormalizedChunk>;
  embeddings?(req: EmbeddingRequest, signal: AbortSignal): Promise<NormalizedEmbedding>;
  health(): Promise<ProviderHealth>;
}

// packages/ledger
interface LedgerPort {
  hold(input: { userId: string; amountMicro: bigint; ref: string }): Promise<Hold>;
  settle(holdId: string, actualMicro: bigint): Promise<Settlement>; // release difference
  credit(input: { userId: string; amountMicro: bigint; source: CreditSource; ref: string }): Promise<Entry>;
  balance(userId: string): Promise<{ availableMicro: bigint; reservedMicro: bigint }>;
}

// packages/payments
interface PaymentProviderPort {
  createInvoice(input: { userId: string; amountMicro: bigint; idempotencyKey: string }): Promise<Invoice>;
  verifyWebhook(rawBody: Buffer, signature: string): boolean;
  normalizeEvent(raw: unknown): NormalizedPaymentEvent;
}
```

**Money representation:** integer micro-USD (`bigint` in code, `numeric(20,0)` in Postgres). No
floats anywhere on the money path. All ledger mutations are idempotent on `ref`.

---

## 5. Key flows

### 5.1 Request lifecycle (non-streaming)

```
auth(key) → resolve tenant → rate limit → resolve model alias → balance hold
  → provider call (timeout, retry, failover) → metering → ledger settle
  → usage_record + audit_record → respond
```

### 5.2 Streaming

Hold at start; count tokens incrementally; settle on terminal chunk.

- Client abort → settle delivered tokens only, no retry.
- Provider error **before** first token → failover allowed.
- Provider error **after** first token → settle + terminal error event; no retry (would duplicate text).

### 5.3 Top-up (NowPayments)

```
create invoice → persist payment_intent(pending) → user pays on hosted page
  → IPN received → verify HMAC + status + amount → idempotent credit → notify user
```

### 5.4 Reconciliation

Daily diff of NowPayments payouts vs. ledger credits; alert on any unmatched payment; manual-review
queue for under/overpayment. Details and gates: [10-payments.md](./10-payments.md).

### 5.5 Admin adjustment

Creates a **compensating ledger entry** with actor + reason. Never a balance `UPDATE`. Visible in
`audit_log` and in the user's usage history.

---

## 6. Data model (v1, condensed)

`users`, `accounts` (Better Auth), `sessions`, `api_keys` (hashed, prefix-displayable),
`providers`, `models` (public alias metadata), `model_routes` (alias → provider + upstream model,
many per alias, priority), `pricing_rules` (margin, per-token rates, append-only),
`platform_settings` (margin/limits/min top-up), `ledger_accounts`, `ledger_entries` (append-only),
`holds`, `usage_records`, `payment_intents`, `payment_events` (raw IPN store), `audit_log`.

Invariants enforced in the database, not only in code:

- `balance >= 0` (check constraint on ledger accounts or a maintained-materialized view)
- `sum(entries) = balance` (reconciler asserts this; CI test asserts it under concurrency)
- one credit per `payment_event.id` (unique)
- unique `usage_records.request_id` (idempotent metering)
- `pricing_rules` are append-only with `effective_from`; usage stores the applied rule id

ERD and full column list: `docs/architecture/erd.md`.

---

## 7. Threat model (summary)

| Threat | Control |
|---|---|
| API key leakage | Hash at rest (argon2/scrypt), show once, prefix display, rotation + revoke, per-key scopes and rate limits |
| Double-credit via IPN replay | HMAC-SHA512 signature verify + unique constraint on IPN id + idempotency key |
| Ledger tampering | Append-only entries, no `UPDATE balance`, DB-level constraints, admin actions audited |
| Prompt injection → secret exfiltration | No provider keys in user-controlled paths; secrets only via env/secret store |
| Abuse / free-token farming | Email verification, IP+key rate limits, negative-balance block, anomaly alerts |
| SSRF via provider URLs | Provider base URLs are admin-only config, allowlisted schemes/hosts |
| DoS on streaming | Body-size caps, concurrency caps per key, timeouts, Redis token bucket |
| PII in logs | Structured logging with redaction; never log prompts/completions/keys/emails |
| Supply chain | pnpm lockfile + `--frozen-lockfile`, dependency audit in CI, pinned base images |

Full version with attack trees: `docs/architecture/threat-model.md`.

---

## 8. ADR requirement

Any decision that is expensive to reverse gets an ADR in `docs/adr/NNNN-title.md` (use the
[template](./appendix-a-templates.md#1-adr)). Mandatory ADRs before P3:

1. ORM choice (Prisma vs. Drizzle) and migration tooling → **decided: Drizzle + SQL migrations (ADR-0005)**
2. Ledger model (append-only entries + holds vs. balance columns)
3. Better Auth vs. custom auth; session strategy → **decided: Better Auth sessions + own hashed API keys (ADR-0006)**
4. Streaming implementation (proxy vs. passthrough; backpressure handling)
5. Queue/worker tech (BullMQ + Redis vs. alternatives)
6. Hosting target and managed Postgres/Redis choice → **decided: single 4 GB VM, compose-managed (ADR-0007)**
5b. Public IPN ingress → **decided: public HTTPS endpoint + HMAC + replay window (ADR-0009)**
5c. Catalog source of truth → **decided: DB-driven providers/models/routes (ADR-0010)**
7b. Console delivery → **decided: Vite + React SPA (ADR-0011)**
7. OpenAPI generation strategy (decorators vs. Zod → OpenAPI)
8. Money representation and rounding rules

---

## 9. Exit gate

- HLD and LLD reviewed (architecture/).
- All eight ADRs merged.
- Threat model signed off by owner.
- Test strategy approved (feeds [07-testing.md](./07-testing.md)).
- Local stack shape agreed: `pnpm compose:up` boots api, worker, web, postgres, redis, mock provider.
- Console surface map above matches the shipped routes; user-facing behaviour is documented in
  [14 — User Guide](./14-user-guide.md) and [15 — Admin Guide](./15-admin-guide.md).

---

[← Prev](./04-requirements.md) · [Index](./index.md) · [Next →](./06-build.md)
