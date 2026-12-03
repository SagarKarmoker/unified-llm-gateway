# RAID log

**Phase:** cross-cutting · **Owner:** Platform Owner · **Status:** v1.0 · **Review:** monthly
Companion: [12 — Risk register](../12-risk-register.md) · [13 — Roadmap](../13-roadmap.md) ·
[Tech debt](./tech-debt.md) · [Live board](../../shared_memory.md)

RAID = **R**isks (12-risk-register), **A**ssumptions, **I**ssues, **D**ependencies. This log keeps
the assumptions and dependencies that shape the plan explicit, and tracks issues to closure.

---

## 1. Assumptions

| ID | Assumption | If wrong | Status |
|---|---|---|---|
| A1 | One full-time engineer plus AI agents can carry the v1 scope | Roadmap slips; use the cut lines in 13-roadmap §3 | Holding |
| A2 | A single 4 GB VM can serve launch traffic with compose | Split services or move to managed Postgres; ADR-0007 revisited | Unvalidated — needs the VM bench and a load run |
| A3 | Crypto top-ups need no tax handling, refunds or KYC in our target markets | Product policy and copy change; legal review required | Confirmed by owner |
| A4 | A named Cloudflare tunnel can be stood up on the VM | Public IPN and TLS depend on it; launch blocks | Unverified — owner action |
| A5 | Two live providers are enough for credible failover | Lower availability during a provider outage; mock covers tests only | Partially met — one live provider credential |
| A6 | Customer emails are not needed for v1 (no verification mail, no receipts) | Support load rises; users cannot self-serve password resets | Accepted for v1 |
| A7 | OpenAI-compatible clients work unchanged against our base URL | Compatibility bug; fix in the contract, not in each SDK | Holding — verified with curl and the SDK |
| A8 | Provider pricing stays stable enough that append-only rules suffice | Margin erosion; adjust new rules (append-only preserves history) | Holding |

## 2. Issues

| ID | Issue | Severity | Owner | Status / next step |
|---|---|---|---|---|
| I1 | No real paid NowPayments invoice has exercised the live crediting path | High | Owner | Blocked on paying invoice `5994534438` ($5); mock path verified |
| I2 | Public IPN ingress uses an ephemeral quick tunnel; hostname changes on restart | High | Owner | Named tunnel + DNS; TD-30 |
| I3 | p97.5 latency NFR unverified on production-class hardware | Medium | TL | Run `pnpm bench` on the quiet VM; TD-36/TD-42 |
| I4 | Only one live provider credential; failover is test-only in production | Medium | Owner | `scripts/add-provider.mjs` + `docs/operations/second-provider.md` |
| I5 | Default margin and rate limits are not ratified | Medium | Owner | Review `platform_settings` defaults (10% margin, 120/min per key) |
| I6 | Alerting rules exist as metrics but nobody is paged | Medium | TL | Route alerts to a channel; TD-43 |
| I7 | Backups are scripted but not scheduled; restore is rehearsed manually | Medium | TL | Cron + weekly restore rehearsal; TD-44 |
| I8 | No terms/privacy/acceptable-use pages | Medium | Owner | Legal copy, then a public route; TD-45 |
| I9 | Catalog has many unpriced aliases (only `mock/echo` is routed and priced) | Low | TL | Price and route only what we intend to sell; mark the rest disabled |
| I10 | Demo accounts (`alice`, `bob`) with seeded credit remain in the dev database | Low | TL | Purge or keep with clear dev-only labelling |
| I11 | Playground chat history is browser-local only | Low | TL | Accepted for v1; server-side history is post-launch |
| I12 | No email channel (verification, receipts, password reset) | Low | Owner | Accepted for v1; support is manual |

## 3. Dependencies

| ID | Depends on | Needed for | Owner | Status |
|---|---|---|---|---|
| D-1 | NowPayments production account + IPN secret | Revenue | Owner | Ready |
| D-2 | A real paid invoice on the production account | Proving live crediting (I1) | Owner | Pending |
| D-3 | Domain + named Cloudflare tunnel + DNS | Public ingress, TLS, invoice URLs (I2) | Owner | Pending |
| D-4 | A second live provider account with API credentials | Failover in production (I4) | Owner | Pending |
| D-5 | Quiet production-class VM | Latency NFR evidence (I3) | Owner | Pending — VM exists, must be idle for the run |
| D-6 | Payment of the launch invoice | Closing M4/M7 | Owner | Pending |
| D-7 | Legal/policy copy | Launch readiness (I8) | Owner | Pending |

## 4. Escalation

Anything in §2 with severity High and a blocking dependency is raised to the owner at the next
review, with the exact ask (amount, credential, DNS record) rather than a status statement. See
[13 — Roadmap](../13-roadmap.md) §4 for the review cadence and
[09 — Operations](../09-operations.md) for the incident path.
