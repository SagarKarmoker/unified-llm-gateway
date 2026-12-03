# 13 — Roadmap & Milestones

**Phase:** cross-cutting · **Owner:** Platform Owner · **Basis:** one full-time engineer with agent
assistance

- [← Prev](./12-risk-register.md) · [Index](./index.md) · [Next →](./14-user-guide.md)

---

## 1. Milestones

Status legend: **done** (merged and verified) · **partial** (code exists, evidence outstanding) ·
**open**.

| Milestone | Content | Duration | Exit criteria | Status |
|---|---|---|---|---|
| **M0** Foundation | Monorepo, compose stack, DB schema, auth, CI, observability bootstrap | 1.5 wk | `docker compose up` green, signup/login works, CI gates live | **done** |
| **M1** Key + credit skeleton | API key lifecycle, ledger domain + invariants, balance endpoint | 1.5 wk | Concurrency + invariant tests green | **done** |
| **M2** Gateway core | `/v1/chat/completions` (stream + non-stream), providers + mock, error taxonomy | 2.5 wk | latency budget met, failover test passes | **done** (budget evidence on VM pending) |
| **M3** Metering & pricing | Usage records, token counting, cost/margin, admin pricing | 1.5 wk | Ledger debits match usage within 0.1% on replay | **done** |
| **M4** Payments | NowPayments invoice + IPN + reconciliation (refund path not in scope — all top-ups final) | 2 wk | Replay/forgery suites green, pilot payments reconcile | **partial** — mock path verified; a live paid IPN is owner-blocked |
| **M5** Console | Public catalog/pricing, playground, console shell + profile, admin console | 2.5 wk | UAT sign-off on user and admin journeys | **done** (UAT doc pending) |
| **M6** Hardening | Load, chaos, security review, runbooks, bench gate | 2 wk | All [testing gates](./07-testing.md) passed | **done** (VM bench run pending) |
| **M7** Launch | Canary → full, SLO dashboards, on-call, alerting | 1 wk | 7-day clean SLO window | **open** — owner actions: live payment, named tunnel/DNS, ratify defaults |
| **M8** Post-launch | 2nd/3rd provider, embeddings, margin tuning, UX parity pass | ongoing | Monthly SLO review | **open** — embeddings shipped; second live provider needs credentials |

Compose stack: `pnpm compose:up` boots api, worker, web, postgres and redis (mock provider is the
first provider row).

**Evidence state (2026-12):** 467 tests / 64 files, coverage 93.2% statements · 87.5% branches ·
85.5% functions; 37 contract paths; `pnpm verify` green; smoke suites 14 + 7 steps. Outstanding
evidence is listed in [`shared_memory.md`](../shared_memory.md).

For the shipped behaviour behind each milestone, see [14 — User Guide](./14-user-guide.md) and
[15 — Admin Guide](./15-admin-guide.md).

Total: roughly 12–14 weeks to public launch.

---

## 2. Dependency chain

```
M0 → M1 → M2 → M3 → M4 → M5 → M6 → M7 → M8
              │           │
              └─ E5 routing└─ payments blocked on ledger (M1) and usage (M3)
```

Hard ordering rules:

- Ledger (M1) before any gateway traffic (M2) — you cannot hold funds after the fact.
- Metering (M3) before payments (M4) — top-ups are meaningless if spend is unmeasured.
- Hardening (M6) before launch (M7) — no launch without the security and chaos gates.

---

## 3. Cut lines

If schedule slips, in this order: drop E10 docs site → reduce E8 analytics to a single page → launch
with 1 provider instead of 2 (keeping failover code and a mock) → delay embeddings.

**Never cut:** ledger invariants, IPN verification/replay tests, reconciliation, rollback
procedure, error taxonomy.

---

## 4. Review cadence

- Roadmap reviewed at each milestone exit; slips recorded with cause and recovery plan.
- Weekly capacity check against the current milestone's exit criteria.
- Milestone dates move in this document only — not in side conversations.

---

[← Prev](./12-risk-register.md) · [Index](./index.md) · [Next →](./14-user-guide.md)
