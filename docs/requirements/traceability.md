# Traceability matrix

**Phase:** P1→P4 · **Owner:** Tech Lead · **Status:** v1.0
Companion: [Epics](./epics.md) · [Stories](./stories/v1-shipped.md) ·
[04 — Requirements](../04-requirements.md) · [07 — Testing](../07-testing.md)

- [← Prev](./epics.md) · [Index](../index.md)

Every story maps to at least one automated suite and, where it is a public surface, to a contract path.
The suite count is verified by `pnpm test:coverage` (467 tests / 64 files) and contract drift by
`pnpm openapi` (37 paths) in CI.

---

## 1. Story → test → contract

| Story | Primary tests | Contract path | Status |
|---|---|---|---|
| E1-01 sign up/in | `apps/web/src/pages/Auth*`, Better Auth mount, `scripts/smoke.sh` | `/api/auth/*` | done |
| E1-02 API keys | `packages/auth/src/api-key-service.test.ts`, `key-crypto.test.ts`, `apps/api/src/keys/*.test.ts` | `/console/keys` | done |
| E1-03 profile & sessions | `apps/api/src/auth/session.guard.test.ts`, live `/api/auth/list-sessions` | `/api/auth/*` | done |
| E2-01 reserve/settle/release | `packages/ledger/src/ledger.test.ts`, `postgres-ledger.test.ts` | `/v1/credits/balance` | done |
| E2-02 overage | `apps/api/src/gateway/gateway.overage.test.ts` | `/v1/chat/completions` | done |
| E2-03 adjustments | `apps/api/src/admin/admin.service.test.ts` | `/admin/users/:id/adjustments` | done |
| E3-01 intent | `apps/api/src/payments/payments.service.test.ts`, `payments.controller.test.ts` | `/payments/intents` | done |
| E3-02 signed IPN | `packages/payments/src/payments.test.ts`, `apps/api/src/payments/replay-window.test.ts`, `payments.ipn-concurrency.test.ts` | `/payments/nowpayments/ipn` | done (live paid IPN pending) |
| E4-01 chat JSON | `apps/api/src/gateway/chat.controller.test.ts`, `gateway.service.test.ts` | `/v1/chat/completions` | done |
| E4-02 streaming | `apps/api/src/console/chat.controller.test.ts` (SSE), `scripts/smoke.sh` SSE step | `/v1/chat/completions`, `/console/chat/completions` | done |
| E4-03 embeddings | `apps/api/src/gateway/embeddings.controller.test.ts`, `gateway.embeddings.test.ts` | `/v1/embeddings` | done |
| E4-04 discovery/balance | `apps/api/src/models.controller.test.ts`, `credits.controller.test.ts` | `/v1/models`, `/v1/credits/balance` | done |
| E5-01 failover | `packages/providers/src/resilience.test.ts`, `openai-compatible.test.ts` | `/v1/chat/completions` | done |
| E5-02 breaker/health | `resilience.test.ts`, `apps/api/src/admin/admin.controller.health.test.ts` | `/admin/providers/health` | done |
| E6-01 charge correctness | `packages/contracts/src/money.test.ts`, `apps/api/src/gateway/gateway.concurrency.test.ts` | — | done |
| E6-02 append-only pricing | `apps/api/src/admin/pricing.service.test.ts` | `/admin/pricing` | done |
| E7-01 catalog | `apps/api/src/providers/catalog-loader*.test.ts`, `admin.controller.health.test.ts` | `/admin/models*`, `/admin/registry/reload` | done |
| E7-02 settings | `apps/api/src/admin/settings.service.test.ts` | `/admin/settings` | done |
| E7-03 user management | `apps/api/src/admin/admin.service.test.ts`, `session.guard.test.ts` | `/admin/users*` | done |
| E8-01 usage + CSV | `apps/api/src/console/usage.controller.test.ts`, `apps/web/src/lib/csv.test.ts` | `/console/usage`, `/console/usage/daily` | done |
| E9-01 health/metrics/bench | `apps/api/src/health.controller.test.ts`, `metrics.controller.test.ts`, `bench-harness.test.ts` | `/healthz`, `/readyz`, `/metrics` | done |
| E9-02 hold reaper | `packages/ops/src/hold-reaper.test.ts`, `reaper-race.test.ts` | `/admin/holds/reap` | done |
| E9-03 reconciliation | `packages/ops/src/reconciliation.test.ts`, `provider-reconciliation.test.ts`, `intent-sweeper.test.ts` | `/admin/reconciliation*` | done |
| E10-01 contract + SDK | `packages/sdk/src/client.test.ts`, CI drift gate | all 37 paths | done |
| E10-02 docs | link check in review; guides at `docs/14-user-guide.md`, `docs/15-admin-guide.md` | — | done |
| E11-01 public pages | web build + CDP screenshots | `/public/models` | done |
| E11-02 playground | `apps/api/src/console/chat.controller.test.ts` | `/console/chat/completions` | done |
| E11-03 landing motion | `apps/web/src/lib/scene3d.test.ts` (13 tests) | — | done |
| E12-01 policy surfaces | review of pricing/credits copy; policy in 01-overview §3.4 | — | done |

---

## 2. Cross-cutting suites

| Suite | Guards |
|---|---|
| `packages/ledger/src/postgres-ledger.test.ts` | Money invariants under concurrency; DB check constraints |
| `apps/api/src/gateway/gateway.failure-modes.test.ts` | Provider failure/timeout/cancel behaviour |
| `apps/api/src/ratelimit/*.test.ts` | Bucket math, header semantics, IP vs key isolation |
| `apps/api/src/payments/*ipn*.test.ts` | Replay, forgery, concurrency, review path |
| `apps/api/src/observability/http-spans.test.ts` | Span tree and redaction |
| `scripts/smoke.sh` / `scripts/smoke-payments.sh` | End-to-end journeys on a running stack |
| `scripts/bench.mjs` | p97.5 latency budget gate |

---

## 3. Coverage gate

| Metric | Gate | Current |
|---|---|---|
| Statements | 85% | 93.2% |
| Branches | 80% | 87.5% |
| Functions | 80% | 85.5% |
| Lines | 85% | 93.2% |

`pnpm test:coverage` fails the build below these thresholds; CI runs it on every PR
([08 — Release](../08-release.md) §2).

---

## 4. Keeping this current

A PR that adds or changes a story adds its row here in the same PR
([04 — Requirements](../04-requirements.md) §5.5). A story without a row is not done.
