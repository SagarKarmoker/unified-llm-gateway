# Runbook — Backup and restore

**Type:** routine operation + monthly drill. **Severity budget:** Sev3 for a drill, Sev1 for a
restore after data loss.
**Driver:** `scripts/backup.sh` (dump) and `scripts/restore.sh` (load).
**Related:** [db-failover](./db-failover.md) · [ledger-mismatch](./ledger-mismatch.md) ·
[deploy-rollback](./deploy-rollback.md) · [09-operations.md §5.1](../../09-operations.md#51-operating-cadence)

## 1. What this covers

| | |
|---|---|
| **In scope** | The Postgres database: users, sessions, API keys (hashed), providers/models/routes/pricing, ledger accounts and entries, holds, usage records, payment intents and events, platform settings, feature flags. |
| **Out of scope** | Redis (rate-limit buckets, settings cache — disposable by design, rebuilt on the next request) and `.env`/provider credentials, which live in the deployment's secret store and are never in a dump. |
| **Mechanism** | Logical `pg_dump` (plain SQL) piped through gzip, executed **inside** the compose Postgres service. No host `psql`/`pg_dump` client and no published port are required. |
| **Why logical, not PITR** | A 4 GB single-VM deployment (ADR-0007) has no WAL archive target. RPO is "the moment of the last dump", RTO is bounded by `pg_restore`-equivalent load + migrate + smoke (target ≤ 30 min per [db-failover](./db-failover.md)). |

A dump is customer data. It is created with `umask 077`, it is written to a directory that ignores
itself in git (`.gitignore` containing `*`), and it must be copied off the host before it counts as a
backup. Never paste a dump path into a ticket without checking what it contains.

## 2. Preconditions

Backup:

1. Postgres is up: `docker compose -f infra/docker/compose/docker-compose.prod.yml ps postgres`.
2. Free disk ≥ 3× the expected dump size on the target volume (`df -h`). A gzip of this schema is
   small, but a full disk turns a backup into an outage.
3. `COMPOSE_FILE`, `PGUSER`, `PGDATABASE` match the target (defaults: prod compose file, `gateway`,
   `gateway`).

Restore — stop and reassess if any is false:

1. You know **which** dump and **why**: an incident reference, or a drill ticket. "The newest file"
   is not a reason.
2. The api and worker are stopped, or about to be: they write the ledger, and a restore must not race
   a live write.
3. The current database is preserved if it still has value — take a dump of it first
   (`./scripts/backup.sh`) so the restore itself is reversible.
4. You are not restoring onto the only copy of anything. On production, confirm twice, with a second
   person reading the command.
5. Redis is left alone. Sessions survive; keys issued after the dump keep working but point at rows
   that no longer exist — revoke and reissue API keys for users affected by a restore.

## 3. Backup

```bash
# default: prod compose file, ./backups/gateway-<UTC timestamp>.sql.gz
pnpm backup                       # == ./scripts/backup.sh

# explicit target + location (recommended for the VM)
BACKUP_DIR=/var/backups/gateway ./scripts/backup.sh

# local dev stack instead of the prod compose file
COMPOSE_FILE=infra/docker/compose/docker-compose.yml ./scripts/backup.sh

# see the plan without writing anything
DRY_RUN=1 ./scripts/backup.sh
```

What it does:

1. `pg_isready` inside the `postgres` service (fails fast if the container is down or starting).
2. `pg_dump -U gateway -d gateway --no-owner --no-privileges --clean --if-exists | gzip -c` into
   `gateway-<YYYYMMDDThhmmssZ>.sql.gz`.
3. Verifies the file: non-empty, `gzip -t` passes, and the `PostgreSQL database dump` header is
   present. A partial file is deleted on any failure, so an interrupted backup can never be
   mistaken for a good one.
4. Prints the path and size.

`--no-owner --no-privileges` makes the dump portable to another role; `--clean --if-exists` makes it
self-contained, so `gunzip -c <file> | psql` works as a manual last resort.

| Env | Default | Meaning |
|---|---|---|
| `BACKUP_DIR` | `./backups` | where the dump is written (created, self-ignoring) |
| `COMPOSE_FILE` | `infra/docker/compose/docker-compose.prod.yml` | compose file that owns Postgres |
| `SERVICE` | `postgres` | compose service name |
| `COMPOSE_BIN` | `docker compose` | override for podman/compose v1 |
| `PGUSER` / `PGDATABASE` | `gateway` / `gateway` | in-container socket auth; no password is read or printed |
| `DRY_RUN` | `0` | print the plan and exit |

**Off-host copy is part of the backup.** A dump on the same volume as the database is not a backup.
Copy it (`scp`, object storage, a second volume) in the same window, then prune locally — keep enough
history that a corruption discovered a week later still has a clean dump before it.

## 4. Restore

```bash
# 1. keep an escape hatch — dump the current database first
./scripts/backup.sh

# 2. stop the writers
docker compose -f infra/docker/compose/docker-compose.prod.yml stop api worker

# 3. restore (RESTORE_CONFIRM=1 is mandatory; anything else aborts before touching the database)
RESTORE_CONFIRM=1 ./scripts/restore.sh /var/backups/gateway/gateway-20260101T031500Z.sql.gz

# preview without dropping anything
DRY_RUN=1 ./scripts/restore.sh /var/backups/gateway/gateway-20260101T031500Z.sql.gz
```

`pnpm restore` collides with pnpm's built-in `restore` (an `install` alias) — use
`pnpm run restore -- <file>` or call the script directly.

What it does:

1. Refuses to continue without `RESTORE_CONFIRM=1`, then validates the dump (exists, readable,
   `gzip -t`, pg_dump header) **before** dropping anything — a wrong path cannot leave you with an
   empty database and no source.
2. `DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;`.
3. `gunzip -c <dump> | psql -v ON_ERROR_STOP=1` inside the container. A dump that fails halfway
   aborts loudly instead of leaving a half-populated database that looks plausible.
4. Prints row counts for `user`, `api_keys`, `ledger_entries`, `holds`, `usage_records`,
   `payment_intents` (only the tables present in that dump).
5. Prints the next steps; it does **not** claim the platform is healthy.

| Env | Default | Meaning |
|---|---|---|
| `RESTORE_CONFIRM` | `0` | must be `1` to restore |
| `DRY_RUN` | `0` | print the plan and exit |
| `COMPOSE_FILE` / `SERVICE` / `COMPOSE_BIN` | as above | same as backup |
| `PGUSER` / `PGDATABASE` | `gateway` / `gateway` | in-container socket auth |
| `BASE_URL` | `http://localhost:3000` | only used in the printed next steps |
| `VERBOSE` | `0` | keep psql's per-statement output |

## 5. Verification (do not skip)

In order — each step depends on the previous one being true:

1. **Schema is current.**
   `pnpm db:migrate` → `migrations applied`. A dump taken before a schema change is missing the
   newer migrations; skipping this leaves the api querying columns that do not exist.
2. **Data looks plausible.** Compare the counts the restore printed with the source dump's
   expectations; the ledger is the one that matters:
   ```sql
   SELECT count(*) FROM ledger_entries;                          -- entries, zero-sum, append-only
   SELECT count(*) FROM holds WHERE status = 'open';              -- expect 0 right after a restore
   SELECT count(*) FROM "user";
   SELECT count(*) FROM api_keys WHERE revoked_at IS NULL;
   ```
   (Any `psql` here runs inside the container:
   `docker compose -f infra/docker/compose/docker-compose.prod.yml exec postgres psql -U gateway -d gateway`.)
3. **The api comes back and reports the truth.**
   `docker compose ... start api worker`, then
   `curl -fsS http://localhost:3000/readyz` → `status: "ready"`, `databaseReachable: true`,
   `redisReachable: true`. A `degraded` body means the restore is not done — read the failing check,
   do not restart the api to make the symptom go away.
4. **One billed request succeeds end to end.** `./scripts/smoke.sh` (signup → key → chat → balance
   assertion), or by hand with a real key:
   ```bash
   curl -fsS -H "authorization: Bearer $API_KEY" -H 'content-type: application/json' \
     -X POST http://localhost:3000/v1/chat/completions \
     -d '{"model":"mock/echo","messages":[{"role":"user","content":"post-restore check"}]}'
   ```
   Expect `gateway.charged_micro > 0` and the balance to drop by exactly that amount. This proves the
   ledger accepts writes, which a row count cannot.
5. **The ledger reconciles.** `GET /admin/reconciliation` → `matched: true`. Unknown review rows mean
   the dump is inconsistent with provider usage, or the restore is from the wrong date — investigate
   before serving traffic.
6. **No stale holds were resurrected.** If the dump was taken during traffic, open holds from before
   the dump come back as orphans: `pnpm holds:reap 15` (or `POST /admin/holds/reap`) releases them,
   then re-check `/admin/reconciliation`.

## 6. Failure path

| Where it failed | Symptom | Do this |
|---|---|---|
| Backup — service down | `ABORT: postgres is not accepting connections` | Start the service, check `/readyz`, re-run. Nothing was written. |
| Backup — disk full | `gzip` exits non-zero, partial file removed | Free space, re-run. Never keep the truncated file; it is unrecoverable and looks valid by name. |
| Backup — verification | `dump does not look like a pg_dump file` | The container is not the database you think it is (`SERVICE`/`PGDATABASE`). Fix and re-run. |
| Restore — preflight | `dump is not a valid gzip stream` / header missing | The file is truncated or not a dump. Restore an earlier one; do not try to repair it in place. |
| Restore — `DROP SCHEMA` blocks | command hangs | A writer still holds a lock. Stop api and worker, confirm with `pg_stat_activity`, then re-run. |
| Restore — load fails halfway | `psql` aborts with `ON_ERROR_STOP` | The database is partial. Do **not** start the api. Drop the schema and load the previous dump (`RESTORE_CONFIRM=1 ./scripts/restore.sh <previous>`). |
| Restore — load succeeds, `/readyz` degraded | `databaseReachable:false` | `DATABASE_URL` points somewhere else, or Postgres restarted under you. Compare with `ps` and the api logs. |
| Verification — smoke fails on billing | chat 402/500, or balance unchanged | The ledger tables are missing or empty (`pnpm db:migrate`, re-check counts). Treat as an incomplete restore, not an api bug. |
| Verification — reconciliation mismatch | `matched:false` | [ledger-mismatch](./ledger-mismatch.md). Do not "fix" the ledger by hand; decide between restoring again and a documented adjustment. |

Two rules that outrank everything above:

1. **Never restore twice from the same obviously-bad dump.** Two restores of a corrupt dump produce
   two corrupt databases and no evidence.
2. **Never restore production without a second person on the call**, an announced window, and a dump
   of the pre-restore state.

## 7. Operating cadence

| Cadence | Activity |
|---|---|
| Daily | Automated `./scripts/backup.sh` on the VM, dump copied off-host, old dumps pruned (keep ≥ 7 daily, ≥ 4 weekly) |
| Monthly | Restore drill: newest dump into the **dev** stack, run §5 in full, append a row to the log below ([09-operations.md §5.1](../../09-operations.md#51-operating-cadence)) |
| Quarterly | Restore drill against a production-shaped target (staging), timed end to end, compared with the RTO-30-min budget |
| On every destructive migration | Fresh dump immediately before, kept until the migration is verified (see [deploy-rollback](./deploy-rollback.md)) |

### Drill log

| Date | Direction | Dump | Rows (`ledger_entries`) | Restore + migrate | `/readyz` | Billed request | Reconciled | Notes |
|---|---|---|---|---|---|---|---|---|
| _append one row per drill_ | backup / restore | file name | source vs. restored | elapsed | ready / degraded | pass / fail | matched | link the incident or PR |
