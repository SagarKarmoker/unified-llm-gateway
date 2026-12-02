# Runbook — Deploy and rollback

**Severity:** operational.
**Trigger:** a release, or a bad release in production.

## Deploy (single VM)
1. `git fetch && git checkout <tag>`; confirm CI is green on that commit (verify + integration jobs).
2. Back up first: `docker compose exec postgres pg_dump -U gateway gateway | gzip > pre-deploy.sql.gz`
   and confirm the file size is sane.
3. `pnpm compose:prod:up` — the entrypoint applies forward-only migrations before the api starts.
4. `curl -fsS localhost:3000/readyz` must show `databaseReachable:true`, `redisReachable:true`.
5. `./scripts/smoke.sh` against the deployment; then one real top-up intent if payments changed.
6. Watch `/metrics` error rate and latency for 15 minutes.

## Rollback
- **App only:** `git checkout <previous-tag> && pnpm compose:prod:up`. Migrations stay (forward-only);
  the previous code must tolerate newer nullable columns — this is why migrations are expand/contract.
- **Bad migration:** deploy a corrective forward migration; never `migrate down` in production.
- **Bad pricing/limits:** revert with `PUT /admin/settings` or append a new `pricing_rules` row; no deploy.
- **Bad provider config:** `PATCH /admin/providers/:id` + `POST /admin/registry/reload`.

## Verification after rollback
- `/readyz` ready; `/healthz` 200.
- One chat request billed correctly; `GET /admin/reconciliation` `matched:true`.
- The user-visible error rate returns to baseline.

## Follow-up
Write a postmortem if users were affected. If the cause was a missing gate, add the test that would
have caught it — the release checklist requires failing-first tests for money-path changes.
