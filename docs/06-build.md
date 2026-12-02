# 06 — Build (P3)

**Phase:** P3 · **Owner:** Tech Lead · **Entry:** design gate passed

- [← Prev](./05-design.md) · [Index](./index.md) · [Next →](./07-testing.md)

---

## 1. Engineering standards

- **pnpm only.** No npm/yarn lockfiles. `pnpm install --frozen-lockfile` in CI. Workspace protocol
  for internal packages.
- **NestJS conventions:** one module per bounded context; thin controllers; DTOs validated with
  `class-validator` (or the Zod bridge); providers via DI tokens; no logic in `main.ts`; a global
  exception filter mapping every error to the taxonomy.
- **TypeScript strict**, `noUncheckedIndexedAccess`, no `any` in `packages/ledger` or
  `packages/providers`.
- **Contract first:** DTOs → OpenAPI → `packages/contracts`. OpenAPI diff reviewed in PRs and
  published per release (`/docs`, `/openapi.json`).
- **Migrations:** forward-only, reviewed, tested against a seeded DB in CI; destructive changes use
  expand → migrate → contract across releases.
- **Feature flags** for anything risky on the money or streaming path.
- **No secrets in repo.** `.env.example` only; CI uses platform secrets.

### 1.1 Error taxonomy (implement once, reuse everywhere)

| Class | HTTP | Example code | Client action |
|---|---|---|---|
| Auth | 401 | `invalid_api_key` | Re-authenticate |
| Policy | 403 | `model_not_allowed` | Change request |
| Funds | 402 | `insufficient_credits` | Top up |
| Throttle | 429 | `rate_limit_exceeded` (+ `Retry-After`) | Back off |
| Client abort | 499 | `client_closed_request` | — |
| Provider | 502/503 | `provider_unavailable`, `upstream_timeout` | Retry with backoff |
| Server | 500 | `internal_error` | Contact support |

---

## 2. Branching and commits

- Trunk-based: `main` always releasable; short-lived branches `feat/E4-chat-completions`.
- Conventional Commits; the PR title becomes the changelog entry.
- PR size guideline ≤ 400 changed lines (excluding generated/lock files).
- Squash merge; linear history; tags `v0.x.y` (SemVer), `v1.0.0` at public launch.

---

## 3. PR checklist (green before approval)

- [ ] Story and acceptance criteria linked
- [ ] Unit tests for new logic; integration test for the boundary touched
- [ ] OpenAPI updated and the diff explained
- [ ] Migration and rollback noted (if data changes)
- [ ] Failure modes handled: timeout, provider 5xx, client abort, insufficient balance, replays
- [ ] Telemetry added: log fields, metric, trace span named
- [ ] No secrets, no `console.log`, no commented-out code
- [ ] Docs updated (this index, runbook, or ADR)
- [ ] Coverage gate met on touched packages

---

## 4. Definition of Done

Code merged · tests green · contract published · observability live · feature-flagged ·
docs and runbook updated · deployable to staging · rollback path known · acceptance criteria
demonstrated (screenshot, log, or curl) in the PR.

Coverage floors live in [07-testing.md §1](./07-testing.md#1-test-pyramid).

---

## 5. AI-assisted development rules

This repo is agent-operated; generated code passes the same gates.

1. `AGENTS.md` is the scope contract. Agents read it before proposing changes.
2. Package/API questions resolve against **current upstream docs (`context7`)** — no memorized APIs
   for NestJS, Better Auth, NowPayments, or provider SDKs.
3. Frontend parity work against openrouter.ai uses the **`rea`** skill; findings go to
   `docs/design/reference-notes.md`. Never copy assets, copy, or proprietary design tokens —
   replicate patterns only.
4. Agent-authored PRs are treated as untrusted: the reviewer verifies the diff, not the summary.
5. Agent-written tests must be shown failing before the change and passing after.
6. **Money-path code** (`packages/ledger`, payment webhooks, metering) requires a human reviewer
   regardless of test coverage.
7. Agents do not push to `main`, do not alter CI gates, and do not add dependencies without a
   stated reason in the PR.

---

## 6. Exit gate

- CI green on `main`; coverage gates met.
- No open P0/P1 defects.
- Swagger/OpenAPI current and published.
- Every merged story has a traceability row.
- Staging deploy of the increment succeeded.

---

[← Prev](./05-design.md) · [Index](./index.md) · [Next →](./07-testing.md)
