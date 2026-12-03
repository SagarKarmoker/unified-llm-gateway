# Epic baseline and status

**Phase:** P1 · **Owner:** Tech Lead · **Status:** v1.0
Companion: [04 — Requirements](../04-requirements.md) · [Epic stories](./stories/) ·
[Traceability](./traceability.md) · [Index](../index.md)

- [Index](../index.md) · [Next →](./traceability.md)

Status legend: **done** (shipped and verified) · **partial** · **open**.

---

## 1. Epics

| ID | Epic | Outcome | Status | Evidence |
|---|---|---|---|---|
| **E1** | Identity & tenancy | Sign up, sign in, manage profile, sessions and API keys | **done** | Better Auth 1.7 + scrypt keys; profile & security page; session revoke |
| **E2** | Credit ledger | Balance derived from an append-only, double-entry ledger; debits atomic | **done** | Shared ledger contract suite (memory + Postgres), 20-way concurrency, DB constraints |
| **E3** | Payments (NowPayments) | Crypto top-up: invoice → signed IPN → credited exactly once | **partial** | Mock path fully verified; live invoice created, no real paid IPN yet |
| **E4** | Gateway core | One OpenAI-compatible endpoint for chat (JSON + SSE) and embeddings | **done** | `/v1/chat/completions`, `/v1/embeddings`; smoke steps |
| **E5** | Routing & resilience | Aliases, priority failover, timeouts, circuit breaking, provider health | **done** | Router + breaker tests; health endpoint; console polling |
| **E6** | Metering & pricing | Token accounting, cost/margin, per-request audit, overage collection | **done** | Usage records unique per request; `charge()` overage with review flag |
| **E7** | Admin console | Providers/models/routes/pricing, settings, users, ledger inspection, adjustments | **done** | Admin pages + API; audited mutations |
| **E8** | Usage & analytics | Spend, tokens, status and CSV export for the customer | **done** | Usage page + paged/filtered API + CSV export |
| **E9** | Platform ops | Health, metrics, reconciliation, worker jobs, runbooks, bench gate | **partial** | All shipped; alerting rules and scheduled backups are post-launch |
| **E10** | Developer experience | OpenAPI contract, SDK, quickstart, error taxonomy, user guide | **done** | 37 contract paths, `@gateway/sdk`, `docs/14-user-guide.md` |
| **E11** | Console experience | Public catalog/pricing, playground, sidebar shell, dark theme, 3D landing | **done** | CDP screenshots light/dark/mobile; scene tests |
| **E12** | Governance & policy | No refunds, no tax, no KYC, all countries; audit trail; disabled accounts | **done** | Policy in 01-overview §3.4; disable/enable + audit rows |

---

## 2. Sequencing (actual)

```
E1 → E2 → E4 → E6 → E3 → E5 → E7 → E8 → E9 → E10 → E11 → E12
```

E2 before E4 was mandatory: no gateway traffic before the ledger could hold funds correctly. That
ordering held; payments (E3) landed after metering (E6) so top-ups had something to spend on.

---

## 3. Deferred / not in v1

Card payments, postpaid credit lines, organisations/teams, BYOK, fine-tuning, batch API, OAuth
providers, email notification channel, server-side chat history, alerting automation, OTLP export.

## 4. Where the stories live

V1 stories are consolidated in [`stories/v1-shipped.md`](./stories/v1-shipped.md) with Gherkin
acceptance criteria, because they shipped as parallel lanes rather than one-file-per-story. New work
follows the one-file-per-story rule in [04 — Requirements](../04-requirements.md) §3. The mapping to
tests is in [traceability.md](./traceability.md).
