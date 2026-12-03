# Unified LLM Gateway

Unified, OpenAI-compatible gateway over multiple LLM providers with a prepaid credit ledger and
crypto top-ups (NowPayments, mock provider locally until sandbox credentials exist). See [`AGENTS.md`](./AGENTS.md) for the scope contract and
[`docs/index.md`](./docs/index.md) for the SDLC.

## Status

v1.0 release candidate — all v1 surfaces are implemented and guarded: OpenAI-compatible chat
(JSON + SSE) and embeddings, prepaid ledger with holds and settlement, NowPayments top-ups,
the public catalog/pricing pages, the signed-in console (playground, keys, credits, usage, profile &
security) and the admin platform (users, settings, providers, catalog, reconciliation).
467 tests / 64 files, coverage 93.2 / 87.5 / 85.5, 37 contract paths. Remaining launch items are
owner actions (live paid IPN, named tunnel/DNS, quiet-VM bench) — see
[`shared_memory.md`](./shared_memory.md) and
[`docs/release/uat-2026-12-03.md`](./docs/release/uat-2026-12-03.md).

## Documentation

| You want to… | Read |
|---|---|
| Use the product (sign up, keys, top up, call the API, console) | [`docs/14-user-guide.md`](./docs/14-user-guide.md) |
| Integrate with the API (endpoints, errors, limits, SDK) | [`docs/16-api-reference.md`](./docs/16-api-reference.md) · live Swagger at `/docs` · in-app at `#/docs` |
| Operate the platform (catalog, pricing, users, payments, incidents) | [`docs/15-admin-guide.md`](./docs/15-admin-guide.md) |
| Understand the process, gates and phase documents | [`docs/index.md`](./docs/index.md) |
| See live status, lanes and verification state | [`shared_memory.md`](./shared_memory.md) |

## Quickstart

```bash
pnpm install
cp .env.example .env          # dev placeholders, no real secrets
pnpm compose:up               # postgres :54320, redis :63790
pnpm db:migrate               # apply packages/db/drizzle migrations
pnpm catalog:seed             # mock provider + mock/echo alias (routing comes from the DB)
pnpm test                     # unit + Postgres contract tests
pnpm typecheck
pnpm dev                      # api on :3000, swagger at /docs
pnpm dev:worker               # scheduled jobs (separate process)
pnpm dev:web                  # console on :5173 (proxies to the api)
```

Auth and API smoke (server running):

```bash
# signup, session cookie in cookie.jar
curl -s -c cookie.jar -X POST localhost:3000/api/auth/sign-up/email \
  -H 'content-type: application/json' \
  -d '{"name":"Dev","email":"dev@test.local","password":"correct-horse-battery"}'

curl -s -b cookie.jar localhost:3000/console/me

# issue a key (secret is shown once)
curl -s -b cookie.jar -X POST localhost:3000/console/keys \
  -H 'content-type: application/json' -d '{"name":"laptop"}'

curl -s -H "authorization: Bearer sk_ullm_..." localhost:3000/v1/models
curl -s -H "authorization: Bearer sk_ullm_..." localhost:3000/v1/credits/balance

# local top-up so the balance is non-zero
pnpm seed:credit <user-id> 12.5

# give a user the admin role (no self-service path by design)
pnpm admin:grant dev@test.local

# release holds older than 15 minutes
pnpm holds:reap 15

# top-up + IPN smoke (mock provider when NOWPAYMENTS_* is empty)
./scripts/smoke-payments.sh

# production-style stack on the 4 GB VM (ADR-0007)
pnpm compose:prod:up

# read-only check of NowPayments credentials (which base does this key belong to?)
pnpm pay:check

# PAYMENTS_PROVIDER=auto|mock|nowpayments (auto = nowpayments when credentials exist)
# ALLOW_LIVE_PAYMENTS=true is required before a live invoice can be created
# public IPN callback for development (ephemeral URL, rewrites .env)
./scripts/tunnel.sh --update-env

# full end-to-end check
./scripts/smoke.sh

# load smoke on the billed chat path (raises limits for the run, then restores them)
pnpm load:smoke

# regenerate typed SDK from the contract
pnpm sdk:generate

# backup / restore (compose Postgres; RESTORE_CONFIRM=1 required to restore)
pnpm backup
RESTORE_CONFIRM=1 pnpm restore ./backups/<file>.sql.gz

# manual resilience drill (stops/restarts only redis; requires CHAOS_CONFIRM=1)
CHAOS_CONFIRM=1 ./scripts/chaos.sh
```

The console needs the api running; Vite proxies same-origin paths so cookies stay first-party.
Set `TRUSTED_ORIGINS` when the console runs on another origin.

## Console

`pnpm dev:web` serves the console at `:5173` (proxying the API): a logged-out landing page, a public
model catalog at `#/models` (with model detail pages), a public price list at `#/pricing`, and the
signed-in workspace. The workspace uses a persistent left sidebar (workspace + admin groups, credit,
account) with a slim contextual header; it covers overview, playground with streaming replies and
local chat history, models with a sortable table view, keys, credits, usage with CSV export,
profile & security (display name, password, active sessions) and the admin surfaces (users,
settings, providers, catalog, reconciliation). ⌘K opens search;
the theme toggle lives in the sidebar (public header when signed out).
The landing hero renders a dependency-free 3D lattice on canvas (perspective projection, mouse
parallax, orbit rings) with entrance and scroll-reveal motion; it pauses off-screen, in hidden tabs,
and falls back to a static frame under `prefers-reduced-motion`. The design language and reference
notes live in `docs/design/reference-notes.md`.

## TypeScript SDK

`packages/sdk` ships generated contract types and a dependency-free client:

```ts
import { createGatewayClient } from '@gateway/sdk';

const gateway = createGatewayClient({ baseUrl: 'http://localhost:3000', apiKey: 'sk_ullm_…' });
const completion = await gateway.chat.completions.create({
  model: 'mock/echo',
  messages: [{ role: 'user', content: 'hello' }],
});
```

## Policies

All countries accepted, no tax handling, **no refunds** (all top-ups final), **no KYC**.
Live invoices require `ALLOW_LIVE_PAYMENTS=true` (off by default); `GET /readyz` shows the payment
environment. Margin and
rate limits are admin-editable at `/admin/settings`; per-model pricing is append-only at
`/admin/pricing`.

## Endpoints (today)

| Surface | Route | Auth |
|---|---|---|
| ops | `GET /healthz`, `GET /readyz`, `GET /metrics` | none (`/metrics` should be network-restricted) |
| identity | `/api/auth/*` (sign-up, sign-in, get-session, sign-out) | Better Auth |
| console | `GET /console/me`, `GET/POST /console/keys`, `DELETE /console/keys/:id`, `GET /console/usage` (paged/filtered), `GET /console/usage/daily`, `GET /console/invoices`, `POST /console/chat/completions` (playground, billed, `stream=true` SSE) | session cookie |
| admin | `GET /admin/users`, `GET/PATCH /admin/users/:id`, `POST /admin/users/:id/sessions/revoke`, `GET/PUT /admin/settings`, `POST /admin/registry/reload`, `GET /admin/overview`, provider/model CRUD, `POST /admin/models/:id/routes`, `DELETE /admin/models/:id/routes/:providerId`, `GET /admin/models/:id/pricing`, `POST /admin/pricing`, `GET /admin/users/:id/ledger`, `POST /admin/users/:id/adjustments`, `POST /admin/holds/reap`, `GET /admin/reconciliation` | session cookie + `admin` role |
| payments | `POST /payments/intents`, `POST /payments/nowpayments/ipn` (raw body, HMAC-SHA512) | session / provider signature |
| public | `GET /public/models` (catalog with list prices) | none (rate limited by IP) |
| public | `GET /v1/models`, `GET /v1/credits/balance` | bearer API key + scope |
| public | `POST /v1/chat/completions` (`stream=false` JSON, `stream=true` SSE, billed per token) | bearer API key + `chat` scope |
| public | `POST /v1/embeddings` (billed per prompt token) | bearer API key |

Public routes are rate limited per API key and per IP (Redis token buckets) and return `429` with
`Retry-After`, `RateLimit-Limit`/`Remaining`/`Reset` (sustained per minute) and
`X-RateLimit-Burst-Limit`/`Remaining` headers. Admin routes and the payment IPN have their own
buckets. Every request carries `x-request-id`; `/metrics` exposes RED metrics, stage span counts and
gateway counters. The OpenAPI contract is committed at
`docs/requirements/contracts/openapi.json` (`pnpm openapi`, enforced by CI).

`pnpm bench` measures the billed chat path against a running API and fails when p97.5 exceeds the
latency budget; `docs/09-operations.md` §2.2 explains how to run it on a quiet host.
[`shared_memory.md`](./shared_memory.md) is the authoritative board.

## Layout

```
apps/api              NestJS HTTP surface (/v1, console, admin)
apps/worker           scheduled reaper + reconciliation (no HTTP)
apps/web              console SPA (Vite + React): keys, credits, usage, admin
packages/config        typed, fail-fast environment schema
packages/contracts     money, error taxonomy, chat contracts (single source of truth)
packages/ledger        append-only credit ledger port + in-memory reference implementation
packages/providers     provider ports, mock provider, model→provider registry
packages/ops           hold reaper, internal + provider reconciliation
packages/payments      NowPayments/mock providers, IPN signatures, provider factory
packages/sdk           generated types for the committed OpenAPI contract
packages/ratelimit     Redis token bucket (per-key + per-IP)
packages/observability Prometheus registry, redaction, JSON logger
packages/ops           hold reaper, reconciliation, intent expiry
infra/docker/compose   local postgres + redis
docs/                  SDLC, requirements, architecture, ADRs, runbooks, user + admin guides,
                       release notes and UAT records
shared_memory.md       agile board and agent handoff protocol
```

## Conventions

- Money is integer micro-USD (`bigint`). Floats are banned on the money path.
- Errors are branchable by code, never by message.
- New provider = new `LlmProvider` implementation + registry entry; nothing else changes.
