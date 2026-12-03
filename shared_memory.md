# Shared Memory — Project State

**Owner:** Platform Owner · **Updated:** 2026-12-03 · **Sprint:** v1.0 release candidate; launch items are owner-blocked
**Read first:** [`AGENTS.md`](./AGENTS.md) → [`docs/index.md`](./docs/index.md) → this file.

This file is the **single source of truth for progress**. Code says what exists; this file says what
is done, what is next, who owns which lane, and what has been verified. If it is not here, it is not
tracked.

---

## 1. How agents use this file

1. **Read before writing.** `AGENTS.md` (scope), `docs/index.md` (process), then §3–§6 here.
2. **Claim a lane, don't invent one.** Work must map to a lane in §5 or a backlog item in §6. If it
   maps to nothing, add it to the backlog first (one line, with an ID).
3. **Respect file ownership.** A lane owns a set of paths (§5.2). Never edit another lane's paths.
   Shared files (`shared_memory.md`, `docs/index.md`, `AGENTS.md`, root `package.json`,
   `pnpm-workspace.yaml`, `.github/`, `apps/api/src/app.module.ts`, `apps/api/src/main.ts`) belong to
   the **integrator**, who merges lane results.
4. **Verify before claiming done.** Run the lane's verification command and paste the result in the
   lane row. "It should work" is not a status.
5. **Append, never rewrite.** Add to §4 with date + evidence. Only the integrator edits board cells;
   agents append evidence lines.
6. **Record decisions where they belong.** Reversible choices stay in the lane notes; expensive ones
   go to `docs/adr/` and are linked from §7.
7. **Update this file in the same PR** as the work.

Status vocabulary: `todo` → `in_progress` → `review` → `done` → `blocked`. Only `done` requires
evidence.

---

## 2. Snapshot

| Field | Value |
|---|---|
| Milestone | M0–M3 **done** · M4 **partial** (mock verified, live paid IPN pending) · M5 **done** · M6 **done** (VM bench pending) · M7 **open** |
| Sprint | 1–7 complete; live production payments wired; worker; DB-driven routing; console shell + profile; **admin user management**; **3D landing + motion**; docs complete (user guide, admin guide, release notes, UAT) |
| Branch | `main` (trunk-based, PR per lane) |
| Verified at | 2026-12-02, see §8 |
| Billable traffic capable | **Yes** — chat/streaming debit the ledger, live NowPayments invoices create, public IPN verified; one real paid IPN still unproven |
| Environment | local: postgres :54320, redis :63790, api :3000, `PAYMENTS_PROVIDER=nowpayments` + `ALLOW_LIVE_PAYMENTS=true`; prod: single 4 GB VM compose (ADR-0007), image verified |

**Honest state:** the full path works end to end — signup → key → billed chat (JSON + SSE) →
crypto top-up → admin adjustments → reconciliation → deployable container, with a complete console,
a documented user guide, and admin tooling for users/pricing/catalog. What remains before launch is
owner work, not code: pay a real invoice to prove the live IPN, stand up a named tunnel + DNS, ratify
the default limits/margin, add a second live provider credential, and re-run `pnpm bench` on a quiet
VM to publish the latency number (dev host p97.5 ≈ 13.6 ms at c=4, laptop variance ±40%).

---

## 3. Execution model (parallel lanes)

Lanes are **self-contained briefs** so they can run concurrently: separate agents, sessions or
worktrees.

- One lane = one owner = one disjoint path set (§5.2). No shared files.
- Hard dependencies are declared; a lane does not start before its dependency is `done`.
- Merge order = dependency order; the integrator rebases and runs `pnpm verify` + `scripts/smoke.sh`
  on `main` after each merge.
- The board is the only coordination channel.
- Every lane ends with verification output, files touched, and decisions needing an ADR.

> Harness note: no subagent runtime is exposed here. Lanes were executed as batched parallel
> workstreams by the orchestrator; the briefs are verbatim what a parallel agent receives.

---

## 4. Completed log (append-only)

| Date | Item | Evidence |
|---|---|---|
| 2026-12-03 | **Hero band**: the landing hero is now a full-bleed band with its own background (violet radial + vertical wash, dark variant), aurora and grid inside it, content on the shell grid | edges 124→1316 at 1440 / 24→366 at 390; `canScrollX=false` |
| 2026-12-03 | **Responsive pass**: audited 22 routes × 10 widths (360–1440) for real horizontal scrollability and offenders outside scroll containers; fixed the `sr-only`-inside-wide-table bug (`position: relative` on scroll containers), stacked admin users/providers tables, console model table and public price table into labelled cards below 720px | audit prints nothing; tap targets all ≥ 28px tall |
| 2026-12-03 | **In-page anchors**: `#how` / `#models-preview` / `#pricing` clear the sticky header (`scroll-margin-top`), repeat clicks work (explicit scroll + `replaceState` instead of a bare hash), deep links reveal the target; previously the first jump hid the eyebrow under the header and a second click did nothing | live: click → top 84px, eyebrow visible; second click still scrolls; `/#how` deep link lands revealed |
| 2026-12-03 | **Landing alignment** one container metric (`--shell-max: 1240px`, `--shell-pad: 24px`) shared by header, landing, benefit strip, footer and wordmark; aurora/grid made true full-bleed with a softer mask (removed the hard edge), benefit strip content moved onto the shell grid, mobile benefit rows left-aligned, copy affordance is a labelled pill | measured edges: hero/feature/pricing/footer/wordmark all 124→1316 at 1440 px and 24→366 at 390 px; `scrollWidth - clientWidth = 0` both |
| 2026-12-03 | **API docs** OpenAPI metadata extracted to `apps/api/src/swagger.ts` (one config for UI + committed contract, version 1.0.0, tags, servers, cookie/bearer schemes) and corrected: console/admin/payments now declare cookie auth, not bearer; new admin-only `GET /admin/contract`; `/docs` + `/openapi.json` serve a **filtered customer subset** (no `/admin/*`, `/metrics` or IPN) | `pnpm openapi` → 38 paths; live check: public doc has 15 paths, zero admin; `/admin/contract` 401 without a session |
| 2026-12-03 | **Web** in-app API reference `#/docs` with on-this-page navigation, search and **role-aware visibility** (anonymous → gateway+public, user → +console/payments, admin → +admin/ops/webhook); every endpoint documents input + output format tables, status and examples | 9 apiDocs tests incl. contract coverage and monotonic narrowing; CDP: anon 5 endpoints, admin 43 |
| 2026-12-03 | **Landing** fancy pass: aurora blobs + masked moving grid, shimmering gradient headline, pill badge, orbiting provider marquee, glowing primary CTA with sheen, and a pure-CSS "live request" card (stepped typing, blinking caret, token/charge footer) | CDP light/dark/mobile/reduced-motion |
| 2026-12-03 | **Landing footer** rebuilt from the outway.com pattern measured with REA (benefit strip → full-bleed brand block → legal row → oversized clipped wordmark); serif pitch line, mono uppercase link columns, working "copy the request" row, status link | `docs/design/reference-notes.md` §outway.com; CDP desktop/mobile, no horizontal overflow |
| 2026-12-03 | Landing header: palette trigger removed on the home route (catalog/pricing keep it); nav reclaims the space, ⌘K still opens the palette | screenshots desktop/mobile |
| 2026-12-03 | **Docs** closed every referenced-but-missing artifact: `docs/architecture/{hld,lld,domain-model,erd,threat-model}.md`, `docs/requirements/{epics,traceability}.md`, `docs/requirements/stories/`, `docs/operations/{raid,tech-debt}.md` | link check across `docs/` clean |
| 2026-12-03 | **Docs** end-user guide `docs/14-user-guide.md`: quickstart, keys + scopes, crypto top-up, chat (JSON/SSE), embeddings, error-code table, rate-limit headers, playground, usage/CSV, ledger rules, profile & security, SDK, troubleshooting | index row + README + overview cross-links |
| 2026-12-03 | **Docs** operator guide `docs/15-admin-guide.md`: access/guard rails, console tour, catalog/routing/pricing checklist, settings table, payments + reconciliation, user actions, health/SLO/bench, incident playbook, hard rules | index row + roadmap link |
| 2026-12-03 | **Docs** release notes `docs/release/release-notes-v1.0.0.md` + UAT record `docs/release/uat-2026-12-03.md` (journeys, defects, evidence, sign-off) | roadmap milestone status column added |
| 2026-12-03 | **Docs** overview/design refresh: product policy (no refunds/tax/KYC), console surface map, ADR-0009/0010/0011 recorded, p97.5 NFR wording, Vite SPA in the topology | `docs/01-overview.md`, `docs/05-design.md` |
| 2026-12-03 | Landing header: palette trigger removed on the home route (catalog/pricing keep it); nav reclaims the space | screenshots desktop/mobile |
| 2026-12-03 | Landing 3D: canvas lattice (Fibonacci sphere + orbit rings, perspective projection, depth shading, pointer parallax), pauses off-screen/hidden tab, reduced-motion static frame | 7 scene3d tests; CDP frames at 1.4 s / 2.6 s |
| 2026-12-03 | Landing motion: staggered hero entrance + IntersectionObserver scroll reveal, all disabled under `prefers-reduced-motion` | screenshots light/dark/mobile/reduced-motion |
| 2026-12-03 | Admin user management: migration `0005` (`disabled`, `disabled_reason`, `disabled_at`), directory + detail APIs, role/access mutations with audit, session revocation, balance adjustment | 460 tests; live disable → 401 |
| 2026-12-03 | Access enforcement: `disabled` in the session payload, session guard rejection, API-key join + per-user cache eviction, last-admin/self-protection rules | unit + DB tests |
| 2026-12-03 | Console Admin · Users page: searchable directory, account panel, disable/enable, promote/demote, revoke sessions, credit adjustment, usage + ledger | CDP screenshots |
| 2026-12-03 | Auth forms: show/hide password toggle (aria-pressed, eye icon, 12-char hint retained) | CDP check: type=text after toggle |
| 2026-12-03 | **Round 7** design parity: measured openrouter tokens (cloud canvas, `#7624f4`, 6–12px radii, 14px/450 body, 72px hero), self-hosted Plus Jakarta Sans + Geist Mono, landing/pricing/catalog restyle | CDP screenshots at 1440 + 390 px |
| 2026-12-03 | **Round 7** console shell: persistent left sidebar (workspace + admin, credit, account), slim contextual header, mobile drawer with backdrop/Escape | screenshots light + dark + mobile |
| 2026-12-03 | **Round 7** Profile & security (`#/profile`): display name, read-only email, password change with session revocation, active-session list with revoke | Better Auth endpoints verified live |
| 2026-12-03 | **Round 7 / UI** token parity + left sidebar + profile page | web build clean; CDP screenshots |
| 2026-12-03 | **Round 6 / lane A** span context (`AsyncLocalStorage`), `http_spans` opt-in log, `gateway_spans_total`, zero-dependency `scripts/bench.mjs` + ops bench section | 39 observability tests; bench PASS on mock |
| 2026-12-03 | **Round 6 / lane B** admin + IPN buckets with settings/env precedence, IPN replay window, standard `RateLimit-*` headers, `unauthorized` for missing sessions | 114 tests; stale IPN → 400 live |
| 2026-12-03 | **Round 6 / lane C** ledger `charge()` overage with review flag, provider reconciliation skips synthetic ids, throttled `last_used_at` on cache hits | 129 tests; balance invariant held |
| 2026-12-03 | **Round 6 / lane D** shared token estimator with per-provider override, full OpenAI-compatible option forwarding + error mapping, `add-provider` CLI + runbook | 53 tests; CLI dry-run verified |
| 2026-12-03 | **Round 6 / lane E** models table view, usage CSV export, public `#/pricing` page | web build clean; CDP screenshots |
| 2026-12-03 | **Round 6 / integration** console SSE streaming + playground history, sampling options in DTO/contract, env schema for new knobs, CSV tests, contract + SDK regen (34 paths) | 452 tests, coverage 93.6/88.2/86.2/93.6 |
| 2026-12-02 | SDLC document set (14 files + index) | `docs/index.md`, links checked |
| 2026-12-02 | pnpm workspace, strict TS base, vitest, CI workflow | `pnpm verify` green |
| 2026-12-02 | `@gateway/config` typed env with fail-fast + empty-placeholder handling | 7 tests |
| 2026-12-02 | `@gateway/contracts` micro-USD money, margin rounding, error taxonomy, chat schemas | 11 tests |
| 2026-12-02 | `@gateway/ledger` append-only in-memory ledger, holds/settle, idempotency, invariant | 13 tests |
| 2026-12-02 | `@gateway/providers` ports, mock provider, registry | 6 tests |
| 2026-12-02 | `@gateway/api` skeleton: health, ready, models, swagger, error mapper | smoke 4 routes |
| 2026-12-02 | **S1-A** `@gateway/db`: 13 tables (9 domain + 4 auth), check constraints, FKs, forward-only migrations | `pnpm db:migrate` applied on compose Postgres |
| 2026-12-02 | **S1-D** `PostgresLedger`: row-locked holds, `ON CONFLICT` idempotency, shared contract suite | 15 tests incl. 20-way concurrency + DB constraint |
| 2026-12-02 | **S1-B** Better Auth 1.7.29 + Drizzle adapter, CLI-generated schema, `role` server-side only, raw-body mount before `express.json` | signup → session → `/console/me` 200 |
| 2026-12-02 | **S1-C** API keys: `sk_ullm_` scrypt hashes, prefix lookup, scopes, revoke, `ApiKeyGuard` | 9 tests + revoked key → 401 |
| 2026-12-02 | **S1-E** `/console/me`, `/console/keys`, `/console/usage`, `/v1/credits/balance` | smoke shows 12.500000 after seed |
| 2026-12-02 | **S1-F** compose verified on host ports 54320/63790, migration script, CI with Postgres+Redis services, `scripts/smoke.sh` | `ci.yml`, smoke PASS |
| 2026-12-02 | ADR-0004..0006 (SWC metadata, Drizzle + SQL ledger, Better Auth + key split) | `docs/adr/` |
| 2026-12-02 | Parallel round 4: analytics/invoices, SDK client, backup/restore, chaos workflow, settle CTE + pool knob | 311 tests |
| 2026-12-02 | Parallel round 3: provider health + console IA, resilience suites, chaos drill, latency round-trip cuts | 283 tests |
| 2026-12-02 | Fixed from review: concurrent IPN double-audit, ledger deadlock retry, reaper interval overflow, flaky reaper suite | tests |
| 2026-12-02 | Parallel round 2: admin IP limits, `/v1/embeddings`, SDK+CI integration job, console settings/readiness | 267 tests |
| 2026-12-02 | Operability: shared RedisConnection (ping + graceful quit), `/readyz` DB+Redis reachability, `TRUST_PROXY_HEADERS`, lazy auth singleton | 241 tests, readyz live |
| 2026-12-02 | Coverage push: console/keys/http-observability tests + exclusion audit → 88.4%, thresholds 85/80/80/85 | `pnpm test:coverage` |
| 2026-12-02 | Round-trip cuts: hold uses one upsert-lock, settle uses `UPDATE … RETURNING` + one entry insert, usage+audit share a CTE; p50 82→52 ms, 220→321 rps | `load:smoke` |
| 2026-12-02 | IP limiter bypasses loopback only in development (production always limited), so smoke/load measure the billed path | middleware test + 429 evidence above |
| 2026-12-02 | Load smoke found scrypt-per-request latency; added a 60 s verification cache (hash-keyed, cleared on revoke) → 131→220 rps, p50 145→82 ms | `packages/auth` cache tests + measured run |
| 2026-12-02 | **Deployment verified**: prod compose (isolated project/volumes), explicit SWC register file, worker healthcheck disabled, image boots and serves | `docker compose ... ps` healthy |
| 2026-12-02 | Route priority: per-alias `model_routes.priority` now orders failover (registry holder sorts) | catalog test: route priority beats provider priority |
| 2026-12-02 | `payments.expire` worker task + `IntentSweeper` (+ audit); console model creation and pricing editor | 2 sweeper tests; worker `task_done`; admin flow live |
| 2026-12-02 | Dev DB reconciled clean (0 credited-without-ledger, 0 orphans, 0 stale intents) and live invoice preserved | `matched: true` |
| 2026-12-02 | **S4-F** console SPA: auth, keys (create/revoke, secret once), top-up invoice, usage, admin settings/catalog/routes/reconciliation | `vite build` + proxy signup verified |
| 2026-12-02 | Pricing safety: adapter-priced models without a rule now return `pricing_not_configured` (503) instead of serving free traffic | 2 tests |
| 2026-12-02 | **S4-E** catalog routing: `models` + `model_routes` (composite PK), DB loader with ConfiguredProvider alias mapping, holder + `POST /admin/registry/reload`, `catalog:seed`, route admin API | 6 loader tests + live reload + smoke |
| 2026-12-02 | **S4-D** `apps/worker` + `@gateway/ops` extraction: overlap-guarded scheduler, graceful shutdown, JSON task logs; compose worker service | 4 tests + live run |
| 2026-12-02 | Test hygiene: ops/payments suites delete their own users/events; dev DB reconciled to 0 anomalies | psql counts 0/0/0 |
| 2026-12-02 | Live production payments: production base + `ALLOW_LIVE_PAYMENTS=true`, Cloudflare quick tunnel for IPN, first unpaid invoice created | ADR-0009, `scripts/tunnel.sh` |
| 2026-12-02 | **S3-2b** provider reconciliation: read-only status/amount diff per stored event, lookup errors, audit; admin endpoint | 5 stub tests |
| 2026-12-02 | Payment safety: `ALLOW_LIVE_PAYMENTS` interlock, `PAYMENTS_PROVIDER` switch, failed invoice marks intent `failed` + returns 502, `/readyz` shows environment | 2 tests + live check |
| 2026-12-02 | **S4-A/B** admin-editable settings + pricing rules in the billing path (ADR-0008), audit rows, 15 s cache | 6 tests + live limit change |
| 2026-12-02 | **S4-C** single-VM deployment: `api.Dockerfile`, entrypoint migrations, prod compose with memory limits, ADR-0007 | compose config valid |
| 2026-12-02 | Decisions closed: all countries, no tax handling, no refunds, no KYC, 4 GB VM, admin-settable pricing/limits | `docs/03-inception.md`, `docs/10-payments.md` |
| 2026-12-02 | Coverage gate live (TD-1 closed): `pnpm test:coverage` in CI, thresholds 65/55/60/65 | 122 tests, 67.3% stmts |
| 2026-12-02 | Runbooks for the new failure modes: IPN failure, ledger mismatch, hold leak | `docs/operations/runbooks/` |
| 2026-12-02 | **S3-2a** reconciliation: credited-event↔ledger-credit join, orphan top-ups, stale intents/holds, review count, audit per run | 4 DB tests + `GET /admin/reconciliation` |
| 2026-12-02 | **S3-1a** `@gateway/payments`: port, NowPayments + Mock providers, stable-JSON HMAC-SHA512 signature, normalization | 5 tests (signature tamper, normalize, invoice shape) |
| 2026-12-02 | **S3-1b** top-up pipeline: intent → invoice → raw IPN endpoint → verify → credit once → event + audit; mismatch → review; replayed IPN no-op | 5 DB tests + `scripts/smoke-payments.sh` PASS |
| 2026-12-02 | **S3-3** admin API: provider/model CRUD, append-only pricing rules, ledger inspection, compensating credit/debit with audit + replay guard | 6 DB tests |
| 2026-12-02 | **S3-4** `AdminGuard` (session + server-side role), `pnpm admin:grant <email>` bootstrap | non-admin 403, granted admin 200 in smoke |
| 2026-12-02 | **S3-5** `HoldReaper` (stale holds → settle 0 + audit), admin trigger + `pnpm holds:reap` cron script | 2 tests + smoke step 13 |
| 2026-12-02 | **S2-E** observability: `@gateway/observability` (metrics registry, redaction, JSON logger), request-id + access log + RED metrics middleware, `/metrics` | 4 tests + live scrape |
| 2026-12-02 | **S2-F** contract lock: `apps/api/scripts/openapi.ts` writes committed OpenAPI, CI diff gate | 9 paths generated |
| 2026-12-02 | **S2-C** failover: ordered candidates, per-provider circuit breaker (open/half-open/closed), failover only before first token | 4 breaker tests + 2 gateway tests |
| 2026-12-02 | **S2-B** streaming: SSE chunk relay, consumer abort settles delivered tokens, mid-stream failure releases hold | 3 tests + live SSE run (charged 11 micro, usage row) |
| 2026-12-02 | **S2-D** `@gateway/ratelimit` Redis token bucket (Lua, fail-open), `RateLimitGuard` on chat+models with headers | 6 tests; smoke burst rejects |
| 2026-12-02 | **S2-A** `/v1/chat/completions`: estimate → hold → provider → settle → usage + audit, replay guard, charge capped at hold | 5 gateway tests + smoke charges 12.5 USD balance |

Verification totals: **476 tests / 65 files**, coverage 92.0% stmts / 87.5% branches / 84.3% functions;
34 contract paths; landing, catalog, pricing, table view, detail, playground (streaming + history),
palette, admin settings and dark mode verified by screenshots; latency harness exercised against the
mock provider; IPN replay window and rate-limit headers verified live; worker run verified; coverage
gate green (85/80/80/85); **all projects typecheck clean**; 14-step end-to-end smoke PASS.

---

### Round 6 — five parallel sub-agents (manager-integrated)

| Lane | Scope | Commits |
|---|---|---|
| A | observability spans, `pnpm bench` NFR harness, ops docs | 5 |
| B | admin/IPN throttling, IPN replay window, `RateLimit-*` headers, session error taxonomy | 4 |
| C | ledger overage charge, reconciliation filtering, `last_used_at` touch | 4 |
| D | token estimator, OpenAI-compatible fidelity, `add-provider` CLI + runbook | 4 |
| E | models table, usage CSV, public pricing page | 3 |

Integration (manager): SSE console streaming + playground local history, sampling fields exposed in
the DTO/contract, env schema for the new knobs, `ApiKeyGuard` clock made injectable (DI boot fix),
CSV unit tests, contract + SDK regeneration, docs/board updates. Each lane ran targeted suites only;
the manager ran the full gate after merging.


## 5. Sprint 2 — board

**Goal:** a real OpenAI-compatible chat endpoint that charges the ledger, streams, survives provider
failure, and is rate limited.
**Milestone:** M1 done, M2 core.

### 5.1 Lane board

| Lane | Scope | Owner | Depends on | Status | Verification |
|---|---|---|---|---|---|
| S2-A | `/v1/chat/completions` (non-stream): alias resolve → hold → provider call → settle → usage record + audit | integrator | — | `done` | 5 integration tests: 402 with no provider call, charge matches usage, provider failure releases hold, replay rejected, invariant holds |
| S2-B | SSE streaming: token relay, client abort settles delivered usage, terminal chunk settles | integrator | S2-A | `done` | 3 stream tests (normal, abort, pre-first-chunk failure) + smoke SSE asserts chunks, [DONE], balance drop |
| S2-C | Resilience: timeouts, failover before first token, per-provider circuit breaker | integrator | S2-A | `done` | 4 breaker tests + 2 gateway failover tests: recovery provider used, circuit opens, hold released |
| S2-D | Rate limiting: Redis token bucket per key (IP-based deferred), `429` + `Retry-After` + `x-ratelimit-*` | integrator | — | `done` | 6 limiter tests + smoke burst: 30 calls yield at least one 429 |
| S2-E | Observability: request ids, structured JSON logs with redaction, `/metrics` RED + gateway counters | integrator | — | `done` | 4 package tests; `/metrics` shows `http_requests_total` and `gateway_requests_total` after smoke |
| S2-F | Contract lock: committed `openapi.json`, CI diff check | integrator | S2-A | `done` | `pnpm openapi` writes 9 paths; CI runs `git diff --exit-code` (SDK types deferred, TD-18) |

### 5.2 Path ownership (no overlap)

| Lane | Owns |
|---|---|
| S2-A | `apps/api/src/gateway/**`, `packages/providers/src/routing.ts` |
| S2-B | `apps/api/src/gateway/stream/**` |
| S2-C | `packages/providers/src/resilience/**`, `packages/providers/src/registry.ts` |
| S2-D | `packages/ratelimit/**`, `apps/api/src/ratelimit/**` |
| S2-E | `packages/observability/**`, `apps/api/src/observability/**` |
| S2-F | `docs/requirements/contracts/**`, `scripts/contract.ts`, `.github/workflows/**` |
| Integrator | `shared_memory.md`, `docs/**`, `AGENTS.md`, root config, `app.module.ts`, `main.ts` |

### 5.3 Dependency graph

```
S2-D ─┐
S2-E ─┼─▶ S2-A ─┬─▶ S2-B
S2-C ─┘         └─▶ S2-F
```

Safe parallel start: **S2-A, S2-D, S2-E** (disjoint paths). **S2-C** touches the provider registry
only and can start once S2-A's routing interface lands. **S2-B** and **S2-F** strictly after S2-A.

### 5.4 Lane briefs (paste into an agent)

```
BRIEF — S2-A: chat completions with ledger charging
Context: read AGENTS.md, docs/05-design.md §5.1, shared_memory.md, packages/ledger/src/contract.ts.
Goal: POST /v1/chat/completions (stream=false) behind ApiKeyGuard + @RequireScopes('chat'):
      resolve model alias via ProviderRegistry, hold estimated cost, call provider, settle actual
      cost (applyMargin), insert usage_records (unique request_id) + audit_log row.
Rules: no provider call when the hold fails (402). Settlement must happen even on provider error
      (settle 0 + release). One transaction per ledger operation; never UPDATE balances directly.
Verify: integration test with mock provider covering success, 402, provider 500, and replay of the
      same request id (no double charge).
Do not touch: streaming paths, packages/providers/src/registry.ts, app.module.ts, shared_memory.md.
```

```
BRIEF — S2-B: streaming
Context: read docs/05-design.md §5.2, shared_memory.md.
Goal: stream=true returns SSE in OpenAI chunk shape; hold at start, count tokens as chunks arrive,
      settle once on terminal chunk; client abort settles delivered tokens only.
Rules: failover allowed only before the first token. After the first token, never retry.
      Terminal error must still settle. No unbounded buffering.
Verify: three tests — normal stream, mid-stream provider drop, client abort — each asserting final
      balance and that reservedMicro returns to 0.
```

```
BRIEF — S2-C: provider resilience
Context: docs/05-design.md §5.1, `docs/07-testing.md` chaos row.
Goal: per-provider timeout, one retry only before first token, failover to the next provider that
      supports the alias, circuit breaker with half-open probe, provider health surfaced on /readyz.
Verify: fault-injection tests for timeout, 500, and hang; assert attempt counts and that only the
      successful attempt is charged.
```

```
BRIEF — S2-D: rate limiting
Context: docs/09-operations.md SLOs, open decision D6.
Goal: Redis token bucket; per-key and per-IP; 429 with Retry-After and code rate_limit_exceeded;
      configurable limits; fail-open with alert if Redis is down.
Verify: burst test (limit+1), window refill test, Redis-down behaviour test.
```

```
BRIEF — S2-E: observability
Context: docs/09-operations.md §1–2.
Goal: request id middleware; structured JSON logs with redaction (no prompts, keys, emails);
      /metrics with request count, latency histogram, provider errors, ledger settle outcomes;
      trace spans around provider calls.
Verify: one request produces a log line with request id + status + tokens, and metrics increment;
      a redaction test proves secrets/prompts never appear.
```

```
BRIEF — S2-F: contract lock
Context: docs/06-build.md contract-first rule.
Goal: commit openapi.json generated from the running app; CI regenerates and fails on diff;
      generate thin TS SDK types into packages/contracts.
Verify: local run is idempotent; a deliberate DTO change makes CI fail.
```

### 5.5 Definition of Done for a lane

Code + tests merged · lane verification pasted in §5.1 · contract diff reviewed · no float or secret
on the money path · `pnpm verify` + `scripts/smoke.sh` green on `main` · shared memory updated by the
integrator.

---

## 6. Backlog

### Sprint 3 (complete)
| ID | Item | Status | Evidence / blocker |
|---|---|---|---|
| S3-1 | NowPayments invoice + IPN (signature verify, replay-proof) | `done (pending a real paid IPN)` | live invoice `5994534438` created on production; public IPN via Cloudflare tunnel returns 401/400/review correctly with the real secret |
| S3-2 | Reconciliation: internal consistency + provider status comparison | `done` | 9 tests; both endpoints live. Provider diff needs a paid payment_id (none yet) |
| S3-3 | Admin API: providers/models/pricing, ledger inspection, adjustments | `done` | 6 DB tests |
| S3-4 | Admin bootstrap + `AdminGuard` | `done` | smoke: 403 then 200 |
| S3-5 | Hold reaper | `done` | 2 tests + admin endpoint |

### Sprint 5+ (remaining v1 scope)
| ID | Item | Status |
|---|---|---|
| S5-1 | Console polish: model browser, provider health, charts, invoices, paging, a11y | `done` (remaining extras in `docs/design/console-notes.md` §5) |
| S5-2 | Second live provider with real pricing rules + tokenizer differences | `ready` — adapter, tokenizer override, `scripts/add-provider.mjs` and runbook shipped; needs provider credentials |
| ~~S5-3~~ | Embeddings endpoint | `done` |
| S5-4 | ≤80 ms overhead NFR (TD-36/TD-42) | `partial` — `pnpm bench` harness ships and gates p97.5; evidence needs the VM |
| S5-5 | Named Cloudflare tunnel + DNS, TLS reverse proxy, VM go-live | `blocked` (domain) |
| S5-6 | One real paid IPN validation (production invoice `5994534438`) | `blocked` (payment) |
| ~~S5-8~~ | Playground streaming + history | `done` (SSE streaming, browser-local history; rooms are post-launch) |
| S5-9 | Models table view, benchmarks, pinned models | `partial` (table view done; no benchmark data source) |
| S5-10 | Distributed tracing (spans) | `partial` (in-process span tree; no OTLP exporter) |
| S5-11 | User + admin documentation, release notes, UAT record | `done` (`docs/14-user-guide.md`, `docs/15-admin-guide.md`, `docs/release/`) |
| S5-12 | Admin platform user management (roles, disable/enable, session revoke, audited adjustment) | `done` (live-verified; audit rows confirmed) |
| S5-13 | Landing 3D scene + motion with reduced-motion fallback | `done` (13 scene tests; CDP frames) |
| ~~S5-7~~ | SDK types generated from the contract | `done` |

### Later / not v1
Cards/Stripe, postpaid credit lines, orgs/teams, BYOK, fine-tuning, batch API, on-prem.

### Tech debt (tracked, with triggers)
| # | Item | Trigger |
|---|---|---|

| ~~TD-1b~~ | ~~coverage below target~~ | resolved: 88.4% stmts with documented exclusions; gate 85/80/80/85 |
| TD-2 | Image runs TypeScript via SWC loader, not a compiled artifact (673 MB image) | revisit after launch (ADR-0007) |
| ~~TD-35~~ | ~~image contains devDeps/web~~ | resolved: 673→381 MB; ~87 MB test-only packages remain until TD-2 |
| ~~TD-8b~~ | ~~IP limits env-only~~ | resolved: in `platform_settings`, live without restart |
| ~~TD-38~~ | ~~forwarded headers always trusted~~ | resolved: `TRUST_PROXY_HEADERS=false` buckets on the socket peer |
| ~~TD-39~~ | ~~readyz does not ping Redis~~ | resolved: bounded Redis ping in `/readyz` |
| TD-36 | p97.5 120–200 ms on the laptop vs the ≤80 ms NFR; harness now exists and can gate the VM run | benchmark on the VM; prepared statements; single Lua for both buckets |
| TD-42 | Load measurements on this laptop vary ±40%; NFR verification needs a quiet host | run the benchmark in CI or on the VM before launch |
| ~~TD-37~~ | ~~`lastUsedAt` only on cache miss~~ | resolved: throttled fire-and-forget touch on cache hits |
| ~~TD-3~~ | ~~no compose api service~~ | resolved: prod compose builds/runs api + worker |
| TD-4 | `seed:credit` is non-idempotent by design | replaced by real top-ups in S3-1 |
| ~~TD-5~~ | ~~admin bootstrap missing~~ | resolved: `pnpm admin:grant` + `AdminGuard` |
| ~~TD-6~~ | ~~session guard error code~~ | resolved: `unauthorized` (401) for missing sessions; API keys keep `invalid_api_key` |
| ~~TD-7~~ | ~~charge capped at the hold~~ | resolved: `charge()` overage + `review: overage_uncovered` when uncollectable |
| ~~TD-8~~ | ~~no per-IP bucket~~ | resolved; IP limits are env-only, not dashboard-editable (TD-8b) |
| ~~TD-9~~ | ~~rate-limit header semantics~~ | resolved: `RateLimit-*` = sustained/min, `X-RateLimit-Burst-*` separate |
| ~~TD-10~~ | ~~redis no shutdown~~ | resolved: shared `RedisConnection.onApplicationShutdown` + SIGTERM quit for the IP client |
| ~~TD-11~~ | ~~No failover/retry~~ | resolved by S2-C |
| TD-12 | Streaming id is derived from request id; provider chunk ids are dropped | accept or map when a second provider lands |
| TD-13 | No retry of the same provider (only failover to the next) | revisit with real provider error rates |
| TD-14 | Breaker state is per-process, not shared | move to Redis when >1 replica |
| TD-15 | In-process span tree only; no OTLP/distributed propagation across services | add an exporter when a second service or collector exists |
| ~~TD-16~~ | ~~metrics unauthenticated~~ | resolved: `METRICS_TOKEN` header check |
| TD-17 | Access log path label uses the matched route; unmatched paths collapse to the raw path | acceptable, watch cardinality |
| ~~TD-18~~ | ~~no SDK types~~ | resolved: `@gateway/sdk` + CI drift gate |
| ~~TD-19~~ | ~~routing ignores the catalog~~ | resolved: routing is DB-driven (ADR-0010) |
| ~~TD-33~~ | ~~route priority unused~~ | resolved: holder sorts candidates by `model_routes.priority` |
| TD-30 | Quick tunnel hostname changes on restart; invoices created against an old URL are dead | named tunnel + DNS on the VM |
| ~~TD-31~~ | ~~IPN replay window~~ | resolved: `ipnMaxAgeSeconds` (default 3600) with newest-timestamp preference |
| TD-28 | Settings cache is per-process (15 s) | acceptable on one VM; revisit with replicas |
| TD-29 | `platform_settings` has no optimistic concurrency check | last write wins, audited; add version column if multi-admin |
| ~~TD-20~~ | ~~admin routes unthrottled~~ | resolved: session bucket (30/120 default, settings-editable) |
| ~~TD-21~~ | ~~reaper has no cron~~ | resolved by S4-D worker |
| TD-22 | Pricing rules drive billing, but the mock adapter still estimates its own cost (fallback) | real adapters require a rule (enforced) |
| ~~TD-23~~ | ~~invoice unexercised~~ | resolved: live production invoice created (unpaid) |
| TD-24 | No refund/exchange-rate handling for crypto amounts | D3 + Sprint 4 |
| ~~TD-25~~ | ~~IPN unthrottled~~ | resolved: IP bucket (30/60 default); allowlist still a Cloudflare/WAF decision |
| ~~TD-26~~ | ~~intents not auto-expired~~ | resolved: `payments.expire` worker task |
| ~~TD-27~~ | ~~reconciliation unscheduled~~ | resolved by S4-D worker |
| ~~TD-32~~ | ~~pending intents never expire~~ | resolved by `payments.expire` worker task |
| ~~TD-34~~ | ~~synthetic ids in provider recon~~ | resolved: only real payment ids are looked up; skipped count reported |
| ~~TD-40~~ | ~~search, detail, playground, dark mode~~ | resolved; remaining: streaming playground, chat history, table view, benchmarks |
| TD-41 | Chaos drill is manual (`scripts/chaos.sh`), not scheduled | run quarterly / before launch |

---

## 7. Decisions and blockers

### 7.1 Decisions made
| # | Decision | Why | Where |
|---|---|---|---|
| AD-1 | Money is integer micro-USD (`bigint` / `numeric(20,0)`) | no float drift | ADR-0001 |
| AD-2 | Append-only ledger with holds + compensating entries | auditability, replay | ADR-0002 |
| AD-3 | Dev runtime: tsx initially, then SWC for decorator metadata | Swagger/Nest need `design:paramtypes` | ADR-0003, ADR-0004 |
| AD-4 | DI uses explicit `@Inject(TOKEN)` | survives transpiler changes | ADR-0004 |
| AD-5 | Build-script approval in `pnpm-workspace.yaml` | pnpm 11 ignores the `pnpm` field | verified install |
| AD-6 | Local ports 54320/63790 | host already uses 5432/6379 | compose verified |
| AD-7 | Drizzle ORM + SQL migrations; hand-written SQL ledger repo | constraints + row locks | ADR-0005 |
| AD-8 | Better Auth for sessions, own scrypt keys for `/v1` | separate human/machine auth; no secret recovery | ADR-0006 |
| AD-9 | Auth mounted before `express.json`, Nest `bodyParser:false` | raw body required by Better Auth | ADR-0006 |
| AD-10 | `role` is `input:false`; admin set server-side only | prevent privilege escalation at signup | ADR-0006 |
| AD-11 | Schema generated for auth tables, hand-written for domain | regenerate from config, no drift | ADR-0005/0006 |
| AD-12 | Deployable on one 4 GB VM via compose with memory limits | owner provisioned one VM (D9) | ADR-0007 |
| AD-13 | Margin + rate limits are DB settings, per-model pricing rules override | owner wants dashboard control (D6/D10) | ADR-0008 |
| AD-14 | Routing is built from `providers` + `models` + `model_routes` at boot/reload | admin edits must change routing | ADR-0010 |
| AD-15 | Console is a Vite/React SPA served same-origin | cookie auth without CORS, no second server | ADR-0011 |
| AD-16 | Overage is charged after settle; uncollectable shortfalls are flagged `overage_uncovered`, never silently capped | delivered traffic must be billed, balance may not go negative | docs/10 §Settlement |
| AD-17 | Admin and IPN traffic get dedicated buckets; IPN is checked before HMAC and fails open | keep a bad webhook flood away from the inference limiter | docs/09 §2.1 |
| AD-18 | Signed IPN events older than `ipnMaxAgeSeconds` are rejected; missing timestamps are accepted | bound replay without breaking provider compatibility | docs/09 §2.1 |
| AD-19 | Rate-limit headers describe the sustained budget; burst state is a separate header pair | clients can tell throttling from a hard limit | docs/09 §2.1 |
| AD-20 | Token estimation lives in `@gateway/providers` with a per-provider env override | gateway holds and adapter billing must not drift | docs/operations/second-provider.md |

### 7.2 Decisions

Closed (`docs/03-inception.md`): **D1** all countries · **D2** no tax handling · **D3** no refunds
(all top-ups final) · **D4** metadata-only retention · **D5** no trial credits · **D6** admin-editable
limits (defaults: 20 burst / 120 rpm per key, 120 / 600 per IP) · **D7** 2 live + 1 mock provider ·
**D8** no KYC · **D9** single 4 GB VM · **D10** admin-editable margin (default 10%) · **D11**
production NowPayments credentials supplied · **D12** Cloudflare tunnel for IPN ingress.

No engineering decision blocks the next lane. Only **owner actions** remain: pay the test invoice
(`5994534438`), point a domain at a named tunnel, and ratify the default limit/margin numbers.

---

## 8. Verification snapshot

| Command | Result | Date |
|---|---|---|
| Markdown link check | all relative `*.md` links across `docs/`, README and shared_memory resolve (only the footer-convention example in `index.md` is intentionally symbolic) | 2026-12-03 |
| OpenAPI public subset | `/openapi.json`: 15 paths, 0 admin/ops/IPN; `/docs` Swagger renders 16 operations and no `/admin` op; `/admin/contract` 401 unauthenticated, full document for an admin | 2026-12-03 |
| API reference visibility | CDP: anonymous `#/docs` shows Gateway (4) + Public (1) only and no admin text; signed-in admin shows 6 groups / 43 endpoints | 2026-12-03 |
| Responsive audit | 22 routes × 10 widths (360/390/414/480/600/768/900/1024/1280/1440): no horizontal scrollability, no offender outside a scroll container, all interactive targets ≥ 28px tall | 2026-12-03 |
| Landing alignment | every band resolves to one grid: hero copy, feature band, pricing card, benefit strip item 1, footer pitch, footer columns and wordmark all start at 124 px and end at 1316 px (1440 px viewport) / 24–366 px (390 px) | 2026-12-03 |
| Footer (REA-measured) | reference tokens captured (bg `rgb(255 82 44)`, serif 44/44, mono 18/500 headings, 12/500 links, 50 px underline field, jumbo wordmark); ours implemented with our colour/type; CDP desktop+mobile, `scrollWidth - clientWidth = 0` | 2026-12-03 |
| Docs set | `docs/14-user-guide.md`, `docs/15-admin-guide.md`, `docs/release/release-notes-v1.0.0.md`, `docs/release/uat-2026-12-03.md`; index/README/overview/design/roadmap cross-linked and footer chain verified | 2026-12-03 |
| `pnpm typecheck` | 6/6 projects clean (config, contracts, db, auth, ledger, providers, api) | 2026-12-02 |
| `pnpm test:coverage` | 476 passed / 476, 65 files; **92.0% stmts / 87.5% branches / 84.3% functions**, gate 85/80/80/85 | 2026-12-03 |
| `pnpm bench` | mock path p97.5 13.6 ms at c=4 on the dev host; 429s excluded and reported; gate fails above `--max-p97` | 2026-12-03 |
| rate-limit headers | live `/v1` response: `RateLimit-Limit: 120`, `Remaining: 119`, `Reset: 1`, `X-RateLimit-Burst-Limit: 20` | 2026-12-03 |
| IPN replay window | signed event 2,791,501 s old → `400 invalid_request` with `ageSeconds`/`maxAgeSeconds` | 2026-12-03 |
| `pnpm openapi` + `sdk:generate` | 38 paths (37 + `GET /admin/contract`); DTO/contract additions (`top_p`, `stop`, `max_completion_tokens`, settings knobs, `unauthorized`) | 2026-12-03 |
| UI screenshots (CDP) | landing, catalog, pricing (public + console), models table, auth, overview, keys, credits, usage, admin settings, streaming playground + history, detail, palette, dark mode, sidebar console (light/dark), profile, mobile drawer | 2026-12-03 |
| console analytics | `usage/daily` zero-filled, `usage?limit/offset/model` with page totals, `invoices` list | 2026-12-02 |
| latency (median of 3) | 345 rps, p50 45 ms, p97.5 120–200 ms depending on host load | 2026-12-02 |
| resilience suites | concurrency, reaper race, IPN replay, failure modes: 10 tests, 5 consecutive clean runs | 2026-12-02 |
| latency (best of 2) | 335 rps, p50 53 ms, p97.5 127 ms, 0 non-2xx after round-trip cuts (run-to-run variance is high) | 2026-12-02 |
| `/v1/embeddings` live | 2 inputs → 8-dim vectors, billed 4 micro, balance dropped | 2026-12-02 |
| admin IP limits | PUT `/admin/settings` 300/900 → persisted and returned | 2026-12-02 |
| `pnpm sdk:generate` | deterministic types from the contract (29 paths) + CI drift gate | 2026-12-02 |
| `docker compose build && up` | 381 MB image, api healthy, migrations, readyz `databaseReachable: true` | 2026-12-02 |
| `readyz` | `databaseReachable: true`, `redisReachable: true`, providers 1 | 2026-12-02 |
| `pnpm build` | `apps/web` tsc + vite build clean (340 kB JS / 101 kB gzip + self-hosted fonts) | 2026-12-03 |
| profile endpoints | `/api/auth/list-sessions` 200, update-user 200, revoke-other-sessions 200 with session cookie | 2026-12-03 |
| admin user access | disable → `/console/me` 401 "disabled by an administrator"; API key 402→401; re-enable restores; audit row written | 2026-12-03 |
| `pnpm load:smoke` | 20 conns / 10 s: **321 rps, p50 52 ms, p97.5 152 ms**, 0 non-2xx (after key cache + round-trip cuts) | 2026-12-02 |
| per-IP limiter under load (before the dev bypass) | 120-burst bucket rejected 104,778 of 105,005 requests with 429 — it works | 2026-12-02 |
| `pnpm compose:prod:up` | image builds, migrations run, api `healthy`, `/readyz` live, signup→key→402→credit→chat ok, worker `matched: true` | 2026-12-02 |
| web dev proxy | `localhost:5173` → signup through proxy → `/console/me` 200 with balance | 2026-12-02 |
| `pnpm dev:worker` | boots, schedules 3 jobs, `task_done` for reap + reconciliation, SIGTERM shuts down cleanly | 2026-12-02 |
| `pnpm db:migrate` | 2 migrations applied; 13 tables, FKs + check constraints present | 2026-12-02 |
| `./scripts/smoke.sh` | PASS (14 steps): signup → session → key → models → 401 → seed 12.5 → chat charged → usage → 429 burst → SSE stream billed → revoke → 401 | 2026-12-02 |
| `GET /openapi.json` | 9 paths (chat + stream), bearer + cookie schemes; contract committed at `docs/requirements/contracts/openapi.json` | 2026-12-02 |
| `GET /metrics` | Prometheus text: `http_requests_total`, `http_request_duration_ms`, `gateway_requests_total`, `gateway_charged_micro_total`, `gateway_tokens_total` | 2026-12-02 |
| `pnpm compose:up` | postgres + redis healthy on 54320/63790 | 2026-12-02 |
| `./scripts/smoke-payments.sh` | PASS (7 steps) with mock provider: intent → signed IPN → 5.000000 credited → replay no-op → forged sig 401 → mismatch review → reconciliation | 2026-12-02 |
| `pnpm pay:check` | Key authenticates at production; sandbox rejects it (expected, by owner decision) | 2026-12-02 |
| live invoice | `POST /payments/intents` → `201`, provider `nowpayments`, invoice `5994534438`, URL `nowpayments.io/payment/?iid=5994534438`, unpaid | 2026-12-02 |
| public IPN (tunnel) | bad sig `401`; real secret + unknown intent `400`; real secret + amount mismatch `200 review` and no credit | 2026-12-02 |


---

## 9. Sprint 1 retro

**Worked:** shared `LedgerPort` contract suite (same tests for memory and Postgres caught the
invariant bug immediately); raw SQL for the ledger; CLI-generated auth schema; smoke script as the
single end-to-end gate.

**Cost us:** the tsx → SWC pivot (esbuild cannot emit `design:paramtypes`, Swagger crashed); host port
collision on 5432/6379 (another project held them); a migration failed because test rows violated a
new FK (fixed by seeding users in the contract suite).

**Actions:** measure coverage before M2 exit (TD-1); keep every new external surface behind a smoke
step; check host ports before adding compose services.

---

## 10. Handoff template

```
Lane: <S2-x>
Status: <todo|in_progress|review|done|blocked>
Changed: <paths>
Verified: <command → result>
Decisions: <none | ADR id + one-line>
Blocked by: <none | item + who can unblock>
Next: <single next action>
```
