# 07 — Testing (P4)

**Phase:** P4 · **Owner:** QA / Tech Lead · **Entry:** build increment deployable to staging

- [← Prev](./06-build.md) · [Index](./index.md) · [Next →](./08-release.md)

---

## 1. Test pyramid

| Layer | Scope | Tool | Gate |
|---|---|---|---|
| Static | Types, lint, dead code, secrets scan | `tsc --noEmit`, ESLint, `pnpm audit`, secret scanner | 0 errors |
| Unit | Domain services, pricing math, ledger invariants | Vitest/Jest | ≥ 90% lines in `ledger`, `providers`, `metering`; ≥ 80% overall |
| Contract | Provider adapters against recorded fixtures | MSW / nock (VCR) | all adapters pass |
| Integration | API + Postgres + Redis via Testcontainers | Supertest | all E1–E7 paths |
| E2E | Signup → key → call → top-up → spend | Playwright + API | happy path + 3 failure paths |
| Load | 200 rps sustained, 50 concurrent streams | `pnpm load:smoke` (autocannon; the `integration` CI job runs a short pass) | p95 overhead ≤ 80 ms, 0 ledger mismatches |

Current measurement (local, mock provider, 20 connections, 10 s): **345 rps median, p50 45 ms,
p97.5 120–200 ms** (host variance is ±40%; treat single runs as indicative) after cutting DB round trips (hold upsert-lock, `UPDATE … RETURNING` on settle, one
statement for usage+audit). The ≤ 80 ms overhead target is still unmet — remaining cost is the
ledger transactions plus two Redis calls (per-IP + per-key buckets).

Coverage: **92.5% statements / 85.4% branches / 82.7% functions**, thresholds locked at 85/80/80/85.
Excluded from coverage with reasons in `vitest.config.ts`: the browser bundle (`apps/web`),
composition roots (`main.ts`, modules, tokens), decorator-only DTOs, and the DB schema/migrations
(covered by integration suites, not unit tests). Coverage: **75.9% statements / 83.1% branches** (target 80%, TD-1b). The ≤ 80 ms overhead target is not met yet; the remaining cost is the per-request ledger
round trips (hold → settle → usage → audit). Tracked in `shared_memory.md` as TD-36.
| Chaos | Provider 5xx / timeout / mid-stream drop | fault-injected adapters | failover works, no loss of funds |
| Security | AuthZ matrix, IDOR, injection, IPN forgery | OWASP ZAP + manual review | no High/Critical |
| Recovery | Restore backup, replay migrations | drill script | RTO ≤ 30 min |

Coverage is measured per package, not repo-wide — a well-tested `web` cannot mask an untested
`ledger`.

---

## 2. Mandatory regression suites (money path)

These seven suites are release-blocking. They live in `apps/api/test/money-path/` and run on every
PR and every release candidate.

1. Insufficient balance → `402`, and **no** provider call is made.
2. Concurrent requests from one key cannot both pass on the same balance (atomic hold).
3. Client disconnect mid-stream → settles delivered tokens only.
4. Provider error before first token → failover succeeds; after first token → settle + terminal error.
5. IPN replayed 5× → exactly one credit.
6. IPN underpayment/overpayment → correct credit + review flag.
7. Admin adjustment → compensating entry, consistent balance, audit row present.

Payment-specific failure matrix: [10-payments.md §4](./10-payments.md#4-failure-tests).

---

## 3. Severity definitions

| Severity | Meaning | Gate impact |
|---|---|---|
| P0 | Money incorrect, data loss, security breach, gateway down | Blocks release; page immediately |
| P1 | Core journey broken (call, top-up, login), no workaround | Blocks release |
| P2 | Degraded but workaround exists | May ship with owner + date |
| P3 | Cosmetic / internal | Backlog |

---

## 4. UAT

Owner-as-admin plus 2 pilot users run the acceptance script on staging with real provider keys and
NowPayments **sandbox**. Result recorded in `docs/release/uat-YYYY-MM-DD.md` with pass/fail per
criterion and any deviations. Sign-off by owner is a release prerequisite.

UAT script covers: signup → verify → key creation → first chat call (stream and non-stream) →
insufficient-balance error → top-up invoice → sandbox payment → balance increase → usage dashboard
accuracy → key revoke → admin ledger inspection.

---

## 5. Test data rules

- Fixtures are deterministic; no live provider calls in CI except a nightly smoke.
- Recorded provider fixtures are scrubbed of account ids, keys, and prompt content.
- Seeded local users: `user@test.local`, `admin@test.local` with documented passwords — never
  reachable in staging or prod.
- Never test against production data; staging restores are anonymized.

---

## 6. Exit gate

QA exit report in `docs/release/qa-YYYY-MM-DD.md` containing:

- coverage by package
- defects by severity with owners and dates
- load results vs. [NFRs](./01-overview.md#4-non-functional-targets)
- chaos results
- security findings
- UAT sign-off
- explicit Go/No-Go recommendation

---

[← Prev](./06-build.md) · [Index](./index.md) · [Next →](./08-release.md)
