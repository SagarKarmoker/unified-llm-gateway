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
| prod | Live | **single 4 GB VM**, compose-managed (ADR-0007) | live |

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

## 2.1 Production topology (single VM)

```bash
cp .env.example .env         # set BETTER_AUTH_SECRET, POSTGRES_PASSWORD, NOWPAYMENTS_*
pnpm compose:prod:up         # builds the api image, starts postgres + redis + api
curl -fsS localhost:3000/readyz
```

Budgets: api 1 GB, postgres 1.5 GB, redis 320 MB, ~1 GB host reserve. Postgres and Redis are not
published; put a TLS reverse proxy in front of the api. Migrations run from the image entrypoint
before the process starts (`SKIP_MIGRATIONS=true` to bypass).

The image runs TypeScript through an **explicit** SWC register config
(`infra/docker/register.cjs`, decorator metadata enabled) rather than relying on ambient
`.swcrc`/tsconfig discovery, which is unreliable inside containers. `pnpm compose:prod:up` was
verified end-to-end: migrations applied, `/readyz` healthy with `paymentsEnvironment: live`, signup →
key → `402` without balance → credit → successful completion, and the worker reported
`matched: true`.

Backups: `pnpm backup` writes a timestamped gzip dump under `./backups` (or `BACKUP_DIR`);
`RESTORE_CONFIRM=1 pnpm restore <file>` restores into the compose Postgres. Schedule the backup and
rehearse a restore before launch (`docs/operations/runbooks/backup-restore.md`).

Console: `pnpm build` produces `apps/web/dist`. Serve it from the same origin as the api (reverse
proxy path `/` → static, `/api|/console|/admin|/v1|/payments` → api) and add that origin to
`TRUSTED_ORIGINS`. There is no separate Node server for the console (ADR-0011).

### Public IPN ingress (ADR-0009)

NowPayments needs a public HTTPS callback. Use a **named** Cloudflare tunnel on the VM (outbound
only, no inbound port):

```bash
cloudflared tunnel create llm-gateway
cloudflared tunnel route dns llm-gateway payments.<domain>
cloudflared tunnel run --token "$CLOUDFLARE_TUNNEL_TOKEN"   # systemd unit in production
```

Config and a hardened systemd unit are provided in `infra/cloudflared/` (`config.example.yml`,
`cloudflared.service`). Copy them to the host, fill the tunnel UUID and hostname, then
`systemctl enable --now cloudflared`.

Set `NOWPAYMENTS_IPN_URL=https://payments.<domain>/payments/nowpayments/ipn`, then
`curl -fsS https://payments.<domain>/readyz`. For development, `./scripts/tunnel.sh --update-env`
starts a quick tunnel; its hostname is **ephemeral** and changes on every restart.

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
| Pricing / rate limits | Admin dashboard (`PUT /admin/settings`), effective within the 15 s cache |

---

## 3.2 VM go-live checklist

- [ ] `.env` on the VM: `NODE_ENV=production`, strong `POSTGRES_PASSWORD` + `BETTER_AUTH_SECRET`,
      `TRUST_PROXY_HEADERS=true`, `ALLOW_LIVE_PAYMENTS=true` (only after a real IPN test)
- [ ] DNS → named Cloudflare tunnel; `cloudflared` systemd unit enabled
- [ ] TLS terminated at Cloudflare; only port 3000 published, Postgres/Redis internal
- [ ] `pnpm compose:prod:up`; `/readyz` ready with both reachability checks
- [ ] `pnpm catalog:seed`; first admin granted with `pnpm admin:grant`
- [ ] `./scripts/smoke.sh` and `./scripts/smoke-payments.sh` green on the VM
- [ ] Backup cron (`pg_dump` + volume snapshot) and one restore rehearsal
- [ ] `METRICS_TOKEN` set and scrape target configured; alert on `/readyz` degraded
- [ ] Chaos drill (§`runbooks/chaos-drill.md`) executed once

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
