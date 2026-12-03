# 01 — Overview

**Phase:** cross-cutting · **Owner:** Platform Owner

- User-facing and operator documentation lives in [14 — User Guide](./14-user-guide.md) and
[15 — Admin Guide](./15-admin-guide.md); the process documents above describe how it was built.

[Index](./index.md) · [Next →](./02-lifecycle.md)

---

## 1. Purpose of the project

A unified API gateway that proxies requests to many LLM providers behind one OpenAI-compatible
surface, meters usage in tokens, bills users from a prepaid credit balance, and lets a platform
owner manage providers, pricing, margins, and users.

Target parity set: **OpenRouter** (UX and API ergonomics), **tokens.bd** (regional, crypto-native
payments).

```mermaid
flowchart LR
  U[User / SDK] -->|API key| API[Gateway API /v1]
  W[Console browser] --> WEB[Web console]
  WEB --> API2[Console + Admin API]
  API --> R[Router + alias resolution]
  R --> P1[Provider A]
  R --> P2[Provider B]
  R --> P3[Mock provider]
  API --> M[Metering]
  M --> L[Credit ledger - Postgres]
  N[NowPayments IPN] --> WK[Worker: verify, credit, reconcile]
  WK --> L
```

---

## 2. Actors

| Actor | Description | Primary surfaces |
|---|---|---|
| **User** (developer / team) | Signs up, creates API keys, tops up credits with crypto, calls the API, uses the playground, views usage, manages profile and sessions | Web console, REST API |
| **Admin / Platform Owner** | Configures providers, models, pricing/margins, manages users (roles, disable/enable, session revoke, audited adjustments), reviews revenue and reconciliation | Admin console, admin REST API |
| **System** | Router, metering, credit ledger, payment reconciler, provider health monitor | Workers, cron |

---

## 3. Scope

### 3.1 In scope (v1)

- Multi-tenant auth (Better Auth) with email/password, session cookies + hashed scoped API keys (OAuth deferred)
- Prepaid credit ledger (double-entry, append-only), atomic debit, holds, settlement, audited adjustments (no refunds — see policy below)
- Unified OpenAI-compatible API: `chat/completions` (streaming + non-streaming), `models`, `embeddings`
- Provider adapters: at minimum 2 live providers + 1 mock provider for test/dev
- Routing policy: model-alias resolution, provider failover, per-request timeout/retry
- Metering: prompt/completion tokens, cost = provider cost × margin, per-request audit record
- Payments: **NowPayments only** — hosted invoice, signed IPN webhook with a replay window, credit-exactly-once, reconciliation
- Console: public catalog/pricing pages, workspace (overview, playground with streaming, keys, credits, usage with CSV export, profile & security), admin surfaces (users, settings, providers, catalog, reconciliation)
- Admin: provider/model CRUD, pricing, user lookup, ledger inspection, manual adjustment with audit trail
- Observability: structured logs, metrics, traces, error-budget dashboard
- Swagger/OpenAPI published and versioned

### 3.2 Out of scope (v1, tracked separately)

Card/Stripe payments, enterprise invoicing, postpaid credit lines, fine-tuning, batch API,
BYOK (bring-your-own-key), teams/organizations beyond a single owner account, on-prem deployment.

### 3.3 Tech constraints (from `AGENTS.md`)

pnpm · NestJS · Better Auth · Swagger · docker compose for local dev · SOLID · NowPayments only ·
`context7` for current upstream docs · `rea` for frontend reference work.

### 3.4 Product policy (v1, fixed)

- **Payments:** crypto top-ups via NowPayments only; no cards, no invoicing, no postpaid lines.
- **Refunds:** none. All top-ups are final.
- **Tax:** not computed, not withheld, not reported.
- **KYC:** none. Customers from all countries are accepted.
- **Currency:** USD; money is integer micro-USD (1 USD = 1,000,000) end to end.
- **Billing:** prepaid; a request only starts when the balance covers its estimate; the balance never
  goes negative.
- **Free tier:** none. The playground is billed like an API call.

These are product decisions, not configuration. Changing one is a scope change that touches
[10 — Payments](./10-payments.md), the console copy and the user guide.

---

## 4. Non-functional targets

| Attribute | Target (v1) |
|---|---|
| Gateway latency overhead | p97.5 ≤ 80 ms added over provider latency (measured by `pnpm bench` on a quiet host) |
| Availability | 99.9% monthly (API plane) |
| Streaming TTFB | ≤ 1.5 s p95 for first token, provider-dependent |
| Throughput | 200 rps sustained, 500 rps burst on 2 API replicas |
| Ledger correctness | Zero tolerance for negative balance or double-spend; daily reconciliation 100% match |
| RPO / RTO | 5 min / 30 min |
| API versioning | `/v1` frozen on release; breaking changes require `/v2` |

These targets are quoted by tests and gates in [Testing](./07-testing.md) and
[Operations](./09-operations.md); changing one requires updating both documents.

---

User-facing and operator documentation lives in [14 — User Guide](./14-user-guide.md) and
[15 — Admin Guide](./15-admin-guide.md); the process documents above describe how it was built.

[Index](./index.md) · [Next →](./02-lifecycle.md)
