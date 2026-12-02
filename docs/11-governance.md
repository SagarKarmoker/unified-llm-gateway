# 11 — Governance, Roles & Metrics

**Phase:** cross-cutting · **Owner:** Platform Owner

- [← Prev](./10-payments.md) · [Index](./index.md) · [Next →](./12-risk-register.md)

---

## 1. RACI

| Activity | Admin/Owner | Tech Lead | Dev | QA | Ops/SRE |
|---|---|---|---|---|---|
| Scope & pricing decisions | A/R | C | I | I | I |
| Architecture & ADRs | A | R | C | C | C |
| Requirements | A | C | R | C | I |
| Implementation | I | A | R | I | I |
| Test strategy | I | A | C | R | C |
| Release go/no-go | A | R | C | C | C |
| Incident command | I | C | C | I | R/A |
| Payment reconciliation | A | C | I | I | R |
| Security review | A | R | C | C | C |

R = responsible, A = accountable, C = consulted, I = informed.

### 1.1 Solo-operator mode

Collapse the roles, not the checks. One person may hold several roles per milestone, but must still
run the QA and Go/No-Go steps **explicitly** — filling the checklist, recording evidence, and
waiting a day before public launch on money-path changes. The document trail is what makes a
one-person gate real.

---

## 2. Delivery metrics

| Metric | Definition | Target |
|---|---|---|
| Cycle time | Story Ready → production | ≤ 5 working days |
| Lead time for changes | Commit → production | ≤ 1 day |
| Deployment frequency | Prod deploys per week | ≥ 3 |
| Change failure rate | Deploys needing rollback/hotfix | ≤ 15% |
| MTTR | Incident start → mitigated | ≤ 30 min (Sev1) |
| Flaky-test rate | Flaky / total runs | ≤ 2% |
| Defect escape rate | Bugs found post-release / total | ≤ 10% |
| Gate compliance | PRs with complete checklist | 100% |

## 3. Product metrics

| Metric | Why it matters |
|---|---|
| Signup → first successful API call | Activation is the only real signup |
| Credit top-up conversion & average size | Revenue engine |
| Monthly gateway volume (tokens, requests, $) | Traction |
| Gross margin per model | Pricing correctness; catch margin leaks |
| Provider mix | Concentration risk |
| p95 latency per model | UX; provider selection input |
| Error rate by error class | Where users fall out |
| Refund / dispute rate | Payment health and fraud signal |
| Negative-balance and reconciliation incidents | Zero-tolerance counters |

Instrumented from day one via `packages/observability`; reviewed weekly (§
[09-operations.md §5](./09-operations.md#5-continuous-improvement-p7)).

---

## 4. Reporting

- Weekly: delivery + product snapshot in `docs/operations/reviews/YYYY-WW.md`
- Monthly: SLO review with error-budget status and actions
- Per release: release notes (`docs/release/`)
- Per incident: postmortem with owned actions

---

[← Prev](./10-payments.md) · [Index](./index.md) · [Next →](./12-risk-register.md)
