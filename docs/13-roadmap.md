# 13 — Roadmap & Milestones

**Phase:** cross-cutting · **Owner:** Platform Owner · **Basis:** one full-time engineer with agent
assistance

- [← Prev](./12-risk-register.md) · [Index](./index.md) · [Next →](./appendix-a-templates.md)

---

## 1. Milestones

| Milestone | Content | Duration | Exit criteria |
|---|---|---|---|
| **M0** Foundation | Monorepo, compose stack, DB schema, auth, CI, observability bootstrap | 1.5 wk | `docker compose up` green, signup/login works, CI gates live |
| **M1** Key + credit skeleton | API key lifecycle, ledger domain + invariants, balance endpoint | 1.5 wk | Concurrency + invariant tests green |
| **M2** Gateway core | `/v1/chat/completions` (stream + non-stream), 1 provider + mock, error taxonomy | 2.5 wk | p95 overhead ≤ 80 ms, failover test passes |
| **M3** Metering & pricing | Usage records, token counting, cost/margin, admin pricing | 1.5 wk | Ledger debits match usage within 0.1% on replay |
| **M4** Payments | NowPayments invoice + IPN + reconciliation + refund path | 2 wk | Replay/forgery suites green, 3 pilot payments reconcile |
| **M5** Console | User dashboard + admin console, usage charts, key UI | 2.5 wk | UAT sign-off on user and admin journeys |
| **M6** Hardening | Load, chaos, security review, runbooks, docs site | 2 wk | All [testing gates](./07-testing.md) passed |
| **M7** Launch | Canary → full, SLO dashboards, on-call | 1 wk | 7-day clean SLO window |
| **M8** Post-launch | 2nd/3rd provider, embeddings, margin tuning, UX parity pass | ongoing | Monthly SLO review |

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

[← Prev](./12-risk-register.md) · [Index](./index.md) · [Next →](./appendix-a-templates.md)
