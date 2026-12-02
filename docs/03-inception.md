# 03 — Inception (P0)

**Phase:** P0 · **Owner:** Platform Owner · **Entry:** `AGENTS.md` agreed as scope baseline

- [← Prev](./02-lifecycle.md) · [Index](./index.md) · [Next →](./04-requirements.md)

---

## 1. Deliverables

1. Project charter — problem, audience, business model, success metrics
2. Signed scope table — [01-overview.md §3](./01-overview.md#3-scope)
3. NFR budget — [01-overview.md §4](./01-overview.md#4-non-functional-targets)
4. Risk register + RAID log — [12-risk-register.md](./12-risk-register.md), `docs/operations/raid.md`
5. Roadmap and milestones — [13-roadmap.md](./13-roadmap.md)
6. Baseline compliance decisions — provider terms of service, crypto-only payment policy, KYC stance

## 2. Exit gate

- Owner approves the charter.
- Every risk has an owner and a mitigation.
- Nothing in scope is unowned.
- All decisions in §3 are `Decided` or explicitly `Deferred` with a date.

---

## 3. Decision log

Fill before P1 starts. `Deferred` rows must state the trigger that forces the decision.

| # | Decision | Choice | Status | Owner | Date |
|---|---|---|---|---|---|
| D1 | Jurisdiction / country availability | **All countries**, no geo restriction | Decided 2026-12-02 | Owner | 2026-12-02 |
| D2 | Tax treatment of crypto top-ups | **No tax handling**; owner handles reporting externally | Decided 2026-12-02 | Owner | 2026-12-02 |
| D3 | Refund policy (crypto-irreversible) | **No refunds**; all top-ups final, published in ToS | Decided 2026-12-02 | Owner | 2026-12-02 |
| D4 | Prompt/completion retention | metadata only, no content storage | Decided 2026-12-02 | Tech Lead | 2026-12-02 |
| D5 | Trial credits | none; abuse posture stays strict | Decided 2026-12-02 | Owner | 2026-12-02 |
| D6 | Rate limits | admin-settable per key (default burst 20 / 120 rpm) | Decided 2026-12-02 | Owner | 2026-12-02 |
| D7 | Provider shortlist for v1 | 2 live + 1 mock (mock ships now) | Decided 2026-12-02 | Tech Lead | 2026-12-02 |
| D8 | KYC stance | **No KYC**, any amount | Decided 2026-12-02 | Owner | 2026-12-02 |
| D9 | Hosting target | **single 4 GB VM**, compose-managed (ADR-0007) | Decided 2026-12-02 | Owner | 2026-12-02 |
| D10 | Pricing model | admin-settable margin + per-model rules (ADR-0008) | Decided 2026-12-02 | Owner | 2026-12-02 |
| D11 | NowPayments sandbox credentials | provided later by owner | Open | Owner | — |

All launch-blocking decisions are closed. The only open item is **D11** (NowPayments sandbox key +
IPN secret), which blocks the live payment integration but not the rest of the build.

---

## 4. Business model (working assumption)

Revenue = Σ (provider cost × margin) per request, paid from prepaid credits bought with crypto.
Margin is set per model by the admin and versioned (`pricing_rules`), so historical usage always
recomputes at the price in force at request time.

Success metrics to instrument from day one:

- signup → first successful API call conversion
- credit top-up conversion and average top-up size
- monthly gateway volume and gross margin per model
- p95 latency and error rate per model/provider

---

## 5. Charter (fill in, one page)

```
Problem:   Developers in <region> need multi-model LLM access without managing N provider accounts,
           cards, and billing relationships.
Solution:  One API key, one prepaid crypto balance, one OpenAI-compatible endpoint, many providers.
Audience:  <indie devs / small teams / agencies>.
Differentiator: crypto-native top-ups + local payment rails (tokens.bd parity).
Non-goals: <see 01-overview §3.2>.
Success:   <3 measurable outcomes with dates>.
```

---

[← Prev](./02-lifecycle.md) · [Index](./index.md) · [Next →](./04-requirements.md)
