# Runbook — Database unavailable / failover

**Severity:** Sev1.
**Alert:** `/readyz` `databaseReachable:false`, connection errors, 500s on every write path.

## Symptom
- Every billed request fails; `/healthz` still 200 (process alive) but `/readyz` is `degraded`.
- Logs show `ECONNREFUSED`/`terminating connection`/`too many connections`.

## Diagnosis
1. `GET /readyz` — confirm `databaseReachable:false` (it pings Postgres with a 1 s timeout).
2. On the VM: `docker compose -f infra/docker/compose/docker-compose.prod.yml ps postgres` and
   `docker logs --tail 100 <postgres-container>`.
3. Check disk (`df -h`), memory (`docker stats --no-stream`) and Postgres logs for
   `out of memory`, `no space left`, or `could not fork`.
4. Confirm connection count vs `max_connections=50`; the api pool defaults to 10.

## Mitigation
- **Container down:** `docker compose ... up -d postgres`; the api reconnects on the next query.
- **Disk full:** free space (old images/logs), then restart Postgres and verify migrations are intact.
- **Connection exhaustion:** restart the api (one process, 10 connections) before raising
  `max_connections`; check for a leaked pool in a recent deploy.
- **Data loss/corruption:** stop writes (`SKIP_MIGRATIONS` irrelevant; scale api down), restore the
  latest `pg_dump` + WAL into a fresh volume, then bring the api back. This is the RTO-30-min path.

## Verification
- `/readyz` `ready` with `databaseReachable:true` and `redisReachable:true`.
- One billed chat and one top-up intent succeed.
- `GET /admin/reconciliation` returns `matched:true` (or only known review rows).

## Follow-up
Record the failure (disk, memory, connections). Add a capacity alert before it recurs; a 4 GB VM
cannot absorb an unmonitored backup + Postgres spike.
