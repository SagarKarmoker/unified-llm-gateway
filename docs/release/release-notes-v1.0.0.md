# Release notes — v1.0.0 (release candidate)

**Date:** 2026-12-03 · **Status:** release candidate, not yet publicly launched
**Owner:** Platform Owner · **Basis:** [08 — Release](../08-release.md) §5

---

## Headline

First complete gateway release: one OpenAI-compatible surface in front of a DB-driven provider
catalog, prepaid per-token billing with an append-only ledger, crypto top-ups via NowPayments, a
public catalog and pricing site, a full signed-in console with a playground, and an admin platform
for catalog, pricing and user management.

## Included

### API

- `POST /v1/chat/completions` — JSON and SSE streaming, per-token billing, `top_p`, `stop`,
  `max_completion_tokens` and `temperature`; provider options forwarded.
- `POST /v1/embeddings` — billed per prompt token.
- `GET /v1/models`, `GET /v1/credits/balance` — key-scoped.
- `POST /console/chat/completions` — billed playground path (`apiKeyId: 'console'`).
- `GET /public/models` — unauthenticated catalog with list prices.
- Failover by route priority with a circuit breaker; weighted per-key and per-IP rate limits with
  `RateLimit-*`, `X-RateLimit-Burst-*` and `Retry-After` headers.
- Stable error taxonomy (`packages/contracts/src/errors.ts`) with `request_id` on every error.

### Money

- Append-only ledger with holds, settlement, release, and audited adjustments; no balance `UPDATE`
  anywhere; balance never negative.
- Overage charged after settlement; uncollectable amounts flagged `overage_uncovered`, never silently
  capped.
- NowPayments invoices, HMAC-SHA512 IPN with a replay window, credit-exactly-once, per-IP IPN bucket
  that fails open, reconciliation view.

### Console (Vite + React SPA, ADR-0011)

- Public: landing with a dependency-free 3D lattice hero, catalog, model detail, pricing, auth.
- Workspace: persistent sidebar shell, overview, playground (streaming, local history), models with a
  sortable table, API keys, credits, usage with CSV export, profile & security (display name,
  password, active sessions), theme toggle, ⌘K palette.
- Admin: users (roles, disable/enable with reason, session revoke, audited credit adjustment,
  ledger), settings, providers, catalog/routes/pricing, reconciliation.

### Platform

- `pnpm verify`, coverage gate (85/80/80/85), 467 tests / 64 files, 93.2 / 87.5 / 85.5.
- Docker compose dev stack, chaos script, load smoke, `pnpm bench` with a latency-budget gate,
  backup/restore scripts, smoke suites (14 + 7 steps).
- Structured logs, RED metrics, opt-in HTTP spans, provider-health polling.

## Not included (v1 scope cuts)

OAuth providers, teams/organisations, batch API, fine-tuning, BYOK, OTLP export, email channel,
server-side chat history, alerting rules, scheduled backup automation, legal pages.

## Known issues

- `pnpm bench` has only been run on a developer host; the p97.5 ≤ 80 ms budget needs a quiet-VM run
  before the number is quoted externally (TD-36/42).
- Live NowPayments path is implemented and unit/integration tested but has not yet been exercised by
  a real paid invoice; the mock path is fully verified.
- Only one live provider credential exists; failover is exercised by tests, not by production
  traffic.

## Upgrade / rollback

Rollback is the previous image tag. Migrations are forward-only; schema changes are additive and
backwards compatible for one release. Rollback matrix: [08 — Release](../08-release.md) §3.1.

## Verification

```bash
pnpm verify          # tests, lint, types, contract drift
pnpm test:coverage   # 467 passed / 64 files, 93.2 / 87.5 / 85.5
./scripts/smoke.sh   # 14 steps
pnpm bench           # run on a quiet host
```
