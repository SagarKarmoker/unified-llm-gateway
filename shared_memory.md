# Shared Memory — Project State

**Owner:** Platform Owner · **Updated:** 2026-12-02 · **Sprint:** 0 (closing) → Sprint 1 (ready)
**Read first:** [`AGENTS.md`](./AGENTS.md) → [`docs/index.md`](./docs/index.md) → this file.

This file is the **single source of truth for progress**. Code says what exists; this file says what
is done, what is next, who owns which lane, and what has been verified. If it is not here, it is not
tracked.

---

## 1. How agents use this file

1. **Read before writing.** `AGENTS.md` (scope), `docs/index.md` (process), then §3–§6 here.
2. **Claim a lane, don't invent one.** Work must map to a lane in §5 or a backlog item in §6. If it
   maps to nothing, add it to the backlog first (one line, with an ID).
3. **Respect file ownership.** A lane owns a set of paths (§5.3). Never edit another lane's paths.
   Shared files (`shared_memory.md`, `docs/index.md`, `AGENTS.md`, root `package.json`,
   `pnpm-workspace.yaml`, `.github/`) belong to the **integrator**, who merges lane results.
4. **Verify before claiming done.** Run the lane's verification command and paste the result in the
   lane row. "It should work" is not a status.
5. **Append, never rewrite history.** Add to §4 (Completed log) with date + evidence. Only the
   integrator edits board cells; agents append evidence lines.
6. **Record decisions where they belong.** Reversible choices go in the lane notes; expensive ones
   go to `docs/adr/` and are linked from §7.
7. **Update this file in the same PR** as the work. That is the definition of "shared memory is
   current".

Status vocabulary: `todo` → `in_progress` → `review` → `done` → `blocked`. Only `done` requires
evidence.

---

## 2. Snapshot

| Field | Value |
|---|---|
| Milestone | M0 Foundation — ~60% (skeleton complete, DB/auth pending) |
| Sprint | 0 closing; Sprint 1 defined and unblocked |
| Branch | `main` (trunk-based, PR per lane) |
| Verified at | 2026-12-02, see §8 |
| Billable traffic capable | **No** — no auth, no DB, no billing wired |
| Environment | local only (compose: postgres + redis, api on :3000) |

**Honest state:** the repository is a verified skeleton. Nothing can be sold or exposed publicly.
The money path exists as a tested in-memory contract, not as persistence.

---

## 3. Execution model (parallel lanes)

Lanes are written as **self-contained briefs** so they can run concurrently: separate agents,
separate sessions, or separate worktrees. Rules that make parallelism safe:

- One lane = one owner = one disjoint path set (§5.3). No shared files.
- Hard dependencies are declared; a lane does not start before its dependency is `done`.
- Merge order = dependency order; the integrator rebases and runs `pnpm verify` on `main` after each
  merge.
- The board is the only coordination channel. No side agreements.
- Every lane ends with: verification output, files touched, and any decision that needs an ADR.

> Harness note: this repo's current harness exposes no subagent runtime. Lanes were executed as
> batched parallel workstreams by the orchestrator, and the briefs below are verbatim what a
> parallel agent should receive. If a subagent tool is added later, no rewriting is needed.

---

## 4. Completed log (append-only)

| Date | Item | Evidence |
|---|---|---|
| 2026-12-02 | SDLC document set (14 files + index) | `docs/index.md`, links checked |
| 2026-12-02 | pnpm workspace, strict TS base, vitest, CI workflow | `pnpm verify` green |
| 2026-12-02 | `@gateway/config` typed env with fail-fast + empty-placeholder handling | 7 tests |
| 2026-12-02 | `@gateway/contracts` micro-USD money, margin rounding, error taxonomy, chat schemas | 11 tests |
| 2026-12-02 | `@gateway/ledger` append-only in-memory ledger, holds/settle, idempotency, invariant | 12 tests |
| 2026-12-02 | `@gateway/providers` ports, mock provider (deterministic, streamable), registry | 6 tests |
| 2026-12-02 | `@gateway/api` Nest skeleton: `/healthz`, `/readyz`, `/v1/models`, Swagger at `/docs` + `/openapi.json`, global error mapper | smoke: 3 endpoints + openapi 200 |
| 2026-12-02 | Local infra: compose postgres 16 + redis 7, `.env.example` | files reviewed; `compose:up` not yet executed on this machine |
| 2026-12-02 | `README.md` quickstart, root scripts | — |

Verification totals: **40 tests / 6 files passing**, **5 projects typecheck clean**, API boots and
serves OpenAPI.

---

## 5. Sprint 1 — board

**Goal:** a user can authenticate, create an API key, and see a balance that comes from Postgres —
with the ledger contract proven against a real database.
**Duration:** 2 weeks · **Capacity:** 1 engineer + agent lanes · **Milestone:** M0 done, M1 started.

### 5.1 Lane board

| Lane | Scope | Owner | Depends on | Status | Verification |
|---|---|---|---|---|---|
| S1-A | DB schema + migrations + constraints | — | — | `todo` | `pnpm db:migrate` on compose DB; constraint tests |
| S1-B | Better Auth wiring + session/console auth | — | S1-A | `todo` | integration: signup → login → session |
| S1-C | API keys: issue/hash/list/revoke/rotate + guard | — | S1-B | `todo` | integration: key auth matrix |
| S1-D | Postgres ledger repository (holds/settle, idempotency) | — | S1-A | `todo` | concurrency test: 2 parallel holds cannot overdraw |
| S1-E | `/v1/credits/balance` + `/console/usage` read endpoints | — | S1-C, S1-D | `todo` | integration + contract diff |
| S1-F | Infra: compose `api` service, migration job, CI integration job | — | S1-A | `todo` | `pnpm compose:up && pnpm db:migrate` from clean clone |

### 5.2 Dependency graph

```
S1-A ─┬─▶ S1-B ─▶ S1-C ─┐
      ├─▶ S1-D ──────────┴─▶ S1-E
      └─▶ S1-F
```

Parallel-safe start: **S1-A** and **S1-F** (F only scaffolds; it consumes A's migration name).
**S1-B** and **S1-D** can run in parallel once A merges. **S1-C** and **S1-E** are serial at the end.

### 5.3 Path ownership (no overlap)

| Lane | Owns |
|---|---|
| S1-A | `packages/db/**`, `infra/migrations/**` |
| S1-B | `packages/auth/**`, `apps/api/src/auth/**` |
| S1-C | `apps/api/src/keys/**`, `packages/auth/src/keys/**` |
| S1-D | `packages/ledger/src/postgres*.ts`, `packages/ledger/src/repository/**` |
| S1-E | `apps/api/src/credits/**`, `apps/api/src/console/**` |
| S1-F | `infra/**`, `.github/workflows/**`, `scripts/**` |
| Integrator | `shared_memory.md`, `docs/**`, `AGENTS.md`, root config, `apps/api/src/app.module.ts` |

`apps/api/src/app.module.ts` is integrator-owned on purpose: lanes expose modules, the integrator
registers them. This removes the most common parallel-merge conflict.

### 5.4 Lane briefs (paste into an agent)

```
BRIEF — S1-A: DB schema and migrations
Context: read AGENTS.md, docs/index.md, docs/05-design.md §6, shared_memory.md.
Goal: packages/db with schema + forward-only migrations for users, api_keys, ledger_accounts,
      ledger_entries, holds, usage_records, payment_intents, payment_events, audit_log.
Rules: money is numeric(20,0) micro-USD; append-only ledger; DB-level constraints for
      non-negative balance, unique (user_id, ref) credit, unique payment_event id;
      no floats; no UPDATE on balance — compensating entries only.
Tools: resolve Prisma/Drizzle APIs against current docs via context7 before coding.
Verify: `pnpm db:migrate` against compose Postgres, then `pnpm test` with constraint tests.
Do not touch: apps/**, packages/ledger/src/ledger.ts, shared_memory.md, docs/index.md.
Report: files, migration names, verification output, ADR needs.
```

```
BRIEF — S1-B: Better Auth
Context: read AGENTS.md, docs/05-design.md §7, docs/06-build.md §5, shared_memory.md.
Goal: email/password + session auth in packages/auth, mounted on apps/api (session cookie,
      role claim admin|user), with tenant id exposed to guards.
Rules: no custom crypto; authorize via guards; never log credentials; config from @gateway/config.
Tools: context7 for the current Better Auth API — do not use remembered call signatures.
Verify: integration test signup → login → session read → logout, plus admin-role guard denial.
Do not touch: packages/db/**, apps/api/src/keys/**, shared_memory.md, docs/index.md.
```

```
BRIEF — S1-C: API keys
Context: read docs/05-design.md §7 (key leakage controls), shared_memory.md.
Goal: issue (show once, store hash + prefix), list (prefix only), revoke, rotate, per-key limits;
      an auth guard that resolves key → tenant and rejects invalid/revoked keys.
Verify: auth matrix tests (valid, revoked, malformed, wrong prefix), key never retrievable after issue.
Do not touch: packages/db/**, packages/ledger/**, shared_memory.md, docs/index.md.
```

```
BRIEF — S1-D: Postgres ledger repository
Context: read packages/ledger/src/ledger.ts and its tests — that is the contract.
Goal: PostgresAdapter implementing LedgerPort with the same semantics, using a single transaction
      per operation and SELECT ... FOR UPDATE (or equivalent) so concurrent holds cannot overdraw.
Verify: run the existing 12 ledger tests against Postgres, plus a 20-way concurrent hold test.
Do not touch: packages/db/** (consume its schema), apps/**, shared_memory.md, docs/index.md.
```

### 5.5 Definition of Done for a lane

Code + tests merged · lane verification pasted in §5.1 · contract diff reviewed · no new secret or
float on the money path · `pnpm verify` green on `main` · shared memory updated by the integrator.

---

## 6. Backlog

### Ready (Sprint 2)
| ID | Item | Epic |
|---|---|---|
| S2-1 | `/v1/chat/completions` non-streaming through the router (mock + 1 live provider) | E4 |
| S2-2 | Streaming proxy with abort propagation and terminal settle | E4/E5 |
| S2-3 | Metering: usage records, cost → price via `applyMargin`, audit record | E6 |
| S2-4 | Provider failover, timeouts, circuit breaker | E5 |
| S2-5 | OpenAPI contract file + generated SDK stub | E10 |

### Next (Sprint 3)
| ID | Item |
|---|---|
| S3-1 | NowPayments invoice creation + IPN endpoint (signature verify, replay-proof) |
| S3-2 | Reconciliation worker + review queue |
| S3-3 | Admin API: providers, models, pricing, ledger inspection, compensating adjustments |
| S3-4 | Rate limiting (Redis token bucket) per key + per IP |

### Later
Frontend console (user + admin, openrouter.ai parity research via `rea`), usage analytics,
embeddings endpoint, second live provider, docs site, observability stack, load/chaos suites.

### Explicitly not in v1
Cards/Stripe, postpaid credit lines, orgs/teams, BYOK, fine-tuning, batch API, on-prem.

---

## 7. Decisions and blockers

### 7.1 Decisions made (this increment)
| # | Decision | Why | Where recorded |
|---|---|---|---|
| AD-1 | Money is integer micro-USD (`bigint` / `numeric(20,0)`) | no float drift on the money path | `packages/contracts/src/money.ts`, ADR-0001 |
| AD-2 | Ledger is append-only with holds, plus compensating entries only | auditability, replayability | `docs/adr/0002-append-only-ledger.md` |
| AD-3 | Runtime = tsx (esbuild) for dev; **no compiled build in Sprint 0** | fastest verified loop; deployment build deferred | `docs/adr/0003-dev-runtime-and-build.md` |
| AD-4 | DI uses explicit `@Inject(TOKEN)` tokens, not reflected metadata | esbuild does not emit decorator metadata | ADR-0003 consequences |
| AD-5 | `pnpm` build-script approval lives in `pnpm-workspace.yaml` | pnpm 11 no longer reads the `pnpm` field | verified `pnpm install` |
| AD-6 | pnpm 11 workspace-wide `onlyBuiltDependencies: [esbuild, @nestjs/core]` | installs fail silently otherwise (vitest/tsx) | `pnpm-workspace.yaml` |

### 7.2 Open decisions (carried from `docs/03-inception.md`)
| # | Decision | Blocks | Owner |
|---|---|---|---|
| D1 | Operating jurisdiction for crypto top-ups | public launch | Owner |
| D2 | Tax treatment of top-ups | public launch | Owner |
| D3 | Refund policy text | launch + payments lane | Owner |
| D5 | Trial credits: none or fixed | auth/abuse design (S1-B) | Owner |
| D6 | Rate limits per key/account | S3-4, abuse posture | Tech Lead |
| D8 | KYC stance for large top-ups | payments lane | Owner |
| D9 | Hosting target | deployment build (ADR-0003 follow-up) | Tech Lead |
| D10 | Pricing model: margin bps default vs. per-model | metering (S2-3) | Owner |

Decision rule: anything blocking a lane must be resolved before that lane starts; anything blocking
launch may stay open but is recorded here with the launch gate it blocks.

---

## 8. Verification snapshot

| Command | Result | Date |
|---|---|---|
| `pnpm typecheck` | 5/5 projects clean (config, contracts, ledger, providers, api) | 2026-12-02 |
| `pnpm test` | 40 passed / 40, 6 files | 2026-12-02 |
| `pnpm dev` smoke | `/healthz` ok, `/readyz` ready, `/v1/models` returns `mock/echo`, `/openapi.json` 200 | 2026-12-02 |
| `pnpm compose:up` | not executed yet (files present) | — |
| Coverage | not measured yet (thresholds defined in `docs/07-testing.md`) | — |

Known gaps (deliberate, tracked):
- No compiled artifact / deploy path (ADR-0003) — required before M2 ends.
- `.env` is a copy of `.env.example`; `NOWPAYMENTS_*` empty ⇒ `paymentsConfigured: false`.
- Mock provider prices at 1 micro-USD per token — placeholder, replaced by `pricing_rules` in S2-3.

---

## 9. Handoff template

```
Lane: <S1-x>
Status: <todo|in_progress|review|done|blocked>
Changed: <paths>
Verified: <command → result>
Decisions: <none | ADR id + one-line>
Blocked by: <none | item + who can unblock>
Next: <single next action>
```
