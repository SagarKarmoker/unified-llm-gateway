# 08 — Release (P5)

**Phase:** P5 · **Owner:** Tech Lead · **Entry:** QA exit report recommends Go

- [← Prev](./07-testing.md) · [Index](./index.md) · [Next →](./09-operations.md)

---

## 1. Environments

| Env | Purpose | Infra | Data |
|---|---|---|---|
| local | Dev loop | `docker compose up` (api, worker, web, pg, redis, mock-provider) | seeded |
| ci | Automated tests | ephemeral runners + Testcontainers | fixtures |
| staging | UAT, load, payment sandbox | same compose/helm as prod | anonymized/seed |
| prod | Live | container platform + managed PG/Redis | live |

Local must be one command:

```bash
pnpm i && pnpm compose:up && pnpm db:migrate && pnpm dev
```

Documented in `README.md`. A broken local setup is a **P1 bug**, not an inconvenience.

---

## 2. CI pipeline (per PR)

```
install (frozen) → lint → typecheck → build → unit → contract → integration (Testcontainers)
→ openapi diff → migrate-on-seed → e2e smoke → security audit → image build (cached)
```

`main` additionally: publish image `sha-<short>` → deploy staging → e2e + k6 smoke → publish
OpenAPI artifact → deploy prod on Go/No-Go.

CI rules:

- Gates are defined in code (`turbo`/Nx pipeline), not in a human checklist.
- Adding a required check requires updating this document in the same PR.
- Flaky tests are quarantined within 24h with a fix owner, never silently retried forever.

---

## 3. Deployment strategy

- Containers, 2+ replicas, rolling update.
- `/healthz` (liveness) and `/readyz` (dependency readiness) on every service.
- Migrations run as a pre-deploy job; **expand → migrate → contract** for anything non-additive.
- Canary at 10% traffic for 15 minutes with auto-abort on error-rate or ledger-mismatch alarm.
- Rollback = redeploy previous image tag + forward-fix migration. **Never `migrate down` in prod.**

### 3.1 Rollback matrix

| Change type | Rollback |
|---|---|
| App only | Redeploy previous tag |
| Additive migration | Keep migration, roll back app |
| Destructive migration | Not allowed in one step; expand/contract required |
| Pricing/margin change | Revert `pricing_rules` row (append new version) |
| Provider config | Flip admin flag; no deploy |

---

## 4. Release checklist

- [ ] Version tagged, changelog generated, OpenAPI published
- [ ] Staging e2e + load passed on the release candidate
- [ ] Migrations reviewed; backup taken and PITR confirmed
- [ ] Dashboards and alerts cover the new paths
- [ ] Runbook updated (top-up failure, provider outage, ledger mismatch)
- [ ] On-call notified; rollback command verified
- [ ] Feature flags default-safe; gateway kill switch tested
- [ ] Go/No-Go decision recorded ([template](./appendix-a-templates.md#2-go--no-go-checklist))

---

## 5. Release notes

Written per release in `docs/release/release-notes-<version>.md`, grouped by epic, with a
**breaking changes** and **migration required** section. Published to the docs site and linked from
the console changelog.

---

[← Prev](./07-testing.md) · [Index](./index.md) · [Next →](./09-operations.md)
