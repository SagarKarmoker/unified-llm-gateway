# 12 — Risk Register

**Phase:** cross-cutting · **Owner:** Platform Owner · **Review:** monthly + at every phase gate

- [← Prev](./11-governance.md) · [Index](./index.md) · [Next →](./13-roadmap.md)

---

## 1. Top risks

| ID | Risk | Impact | Likelihood | Mitigation | Owner |
|---|---|---|---|---|---|
| R1 | Provider price/API drift breaks metering or routing | High | High | Adapter abstraction, price versioning, contract tests, per-provider feature flags | TL |
| R2 | Double-credit or negative balance | Critical | Medium | Idempotency keys, DB constraints, regression suite, daily reconciliation | TL |
| R3 | Irreversible crypto payment disputes | High | Medium | Exact IPN verification, review queue, published refund policy | Owner |
| R4 | Streaming failures / proxy memory leaks | Medium | Medium | Abort propagation, backpressure, chaos tests, concurrency caps | Dev |
| R5 | Abuse / free-token farming | High | High | Rate limits, verification, anomaly alerts, low trial friction | Owner |
| R6 | Legal/tax ambiguity of crypto top-ups | High | Medium | Written stance + ToS before launch; jurisdiction scoped | Owner |
| R7 | Scope creep toward full OpenRouter parity | Medium | High | v1 out-of-scope list enforced at the DoR gate | Owner |
| R8 | AI-generated code quality/security gaps | High | Medium | Human review on money path, failing-test-first rule, security scan | TL |
| R9 | Single provider concentration | Medium | Medium | 2 live providers in v1, failover tested in chaos suite | TL |
| R10 | Key/secret leakage in logs or repo | Critical | Low | Redaction, secret scanning in CI, hashed keys | Ops |

## 2. Scoring

Impact/likelihood are High/Medium/Low; **Critical** impact means money or user data is wrong.
`Critical × Medium` and above requires a mitigation in the current milestone, not a backlog entry.

## 3. Process

- New risks are added by any team member in the PR that introduces them.
- Each gate reviews the register: risks touched by the phase get a status update.
- Closed risks stay in the table with `Resolved:` and the date so the reasoning survives.
- Risks that turn into incidents link the postmortem.
- RAID log detail (assumptions, issues, dependencies) lives in `docs/operations/raid.md`.

---

[← Prev](./11-governance.md) · [Index](./index.md) · [Next →](./13-roadmap.md)
