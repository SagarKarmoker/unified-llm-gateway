#!/usr/bin/env bash
# Restore — load a `pg_dump` produced by scripts/backup.sh into the compose Postgres service.
#
# This is destructive by definition: it drops and recreates the `public` schema, then replays the
# dump. It therefore refuses to run without RESTORE_CONFIRM=1, and it prints the next steps
# (migrate / readiness / smoke) instead of pretending a loaded dump is a working platform.
#
# Safety rails:
#   * RESTORE_CONFIRM=1 is required before anything is read, parsed or dropped;
#   * the dump is validated (exists, readable, valid gzip, pg_dump header) before the schema is
#     touched, so a typo cannot leave you with an empty database and no backup;
#   * `ON_ERROR_STOP=1` on both psql calls: a dump that fails halfway aborts loudly, it does not
#     leave a half-populated database that looks plausible;
#   * no credentials on a command line or in output — psql uses the socket inside the container;
#   * Redis is not touched: sessions and rate-limit buckets survive, so a restore does not log
#     everyone out (and does not invalidate keys handed out after the dump).
#
# Usage:
#   RESTORE_CONFIRM=1 ./scripts/restore.sh ./backups/gateway-20260101T031500Z.sql.gz
#   DRY_RUN=1 ./scripts/restore.sh ./backups/gateway-*.sql.gz      # print the plan only
#
# Env:
#   RESTORE_CONFIRM=1  required to actually restore
#   DRY_RUN=1          print the plan only
#   COMPOSE_FILE       default infra/docker/compose/docker-compose.prod.yml
#   SERVICE            default postgres
#   COMPOSE_BIN        default "docker compose"
#   PGUSER             default gateway
#   PGDATABASE         default gateway
#   BASE_URL           default http://localhost:3000 (printed in the next steps)
#   VERBOSE=1          keep psql's per-statement output instead of discarding it
#
# Runbook: docs/operations/runbooks/backup-restore.md
set -euo pipefail

umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

RESTORE_CONFIRM="${RESTORE_CONFIRM:-0}"
DRY_RUN="${DRY_RUN:-0}"
COMPOSE_FILE="${COMPOSE_FILE:-$REPO_ROOT/infra/docker/compose/docker-compose.prod.yml}"
SERVICE="${SERVICE:-postgres}"
COMPOSE_BIN="${COMPOSE_BIN:-docker compose}"
PGUSER="${PGUSER:-gateway}"
PGDATABASE="${PGDATABASE:-gateway}"
BASE_URL="${BASE_URL:-http://localhost:3000}"
VERBOSE="${VERBOSE:-0}"
DUMP_FILE="${1:-}"
# `pnpm run restore -- <file>` forwards the separator on some pnpm versions; tolerate both forms.
if [ "$DUMP_FILE" = "--" ]; then DUMP_FILE="${2:-}"; fi

log() { printf '%s\n' "$*"; }
step() { printf '\n=== %s\n' "$*"; }
die() { printf 'ABORT: %s\n' "$*" >&2; exit 1; }

compose() {
  # shellcheck disable=SC2086
  $COMPOSE_BIN -f "$COMPOSE_FILE" "$@"
}

# `psql` inside the container. -T disables TTY so it can be piped; the SQL comes from stdin.
psql_file() {
  compose exec -T "$SERVICE" psql -v ON_ERROR_STOP=1 -U "$PGUSER" -d "$PGDATABASE" -X -q "$@"
}
psql_command() { psql_file -At -c "$1"; }

[ "$RESTORE_CONFIRM" = "1" ] || [ "$DRY_RUN" = "1" ] ||
  die "this drops and recreates the database schema; re-run with RESTORE_CONFIRM=1 (or DRY_RUN=1 to see the plan)"

[ -n "$DUMP_FILE" ] || die "usage: RESTORE_CONFIRM=1 ./scripts/restore.sh <dump.sql.gz>"
[ -f "$COMPOSE_FILE" ] || die "compose file not found: $COMPOSE_FILE"
command -v gzip >/dev/null || die "gzip is required"

step "preflight"
[ -f "$DUMP_FILE" ] || die "dump not found: $DUMP_FILE"
[ -r "$DUMP_FILE" ] || die "dump is not readable: $DUMP_FILE"
gzip -t "$DUMP_FILE" 2>/dev/null || die "dump is not a valid gzip stream: $DUMP_FILE"
gunzip -c "$DUMP_FILE" | head -5 | grep -q 'PostgreSQL database dump' ||
  die "dump does not look like a pg_dump file (header missing): $DUMP_FILE"

log "COMPOSE_FILE $COMPOSE_FILE"
log "SERVICE      $SERVICE"
log "DUMP_FILE    $DUMP_FILE ($(du -h "$DUMP_FILE" | cut -f1))"
log "DATABASE     user=$PGUSER db=$PGDATABASE (no credentials are read or printed)"

if [ "$DRY_RUN" = "1" ]; then
  cat <<EOF

DRY RUN — would do:
  1. stop writers:            $COMPOSE_BIN -f $COMPOSE_FILE stop api worker   (by hand, first)
  2. drop and recreate:       psql -c 'DROP SCHEMA IF EXISTS public CASCADE;' -c 'CREATE SCHEMA public;'
  3. load the dump:           gunzip -c $DUMP_FILE | psql -v ON_ERROR_STOP=1
  4. row counts for user, api_keys, ledger_entries, holds, usage_records, payment_intents
  5. print next steps:        pnpm db:migrate, /readyz, smoke, reconciliation
Redis is not touched.
EOF
  exit 0
fi

compose exec -T "$SERVICE" pg_isready -U "$PGUSER" -d "$PGDATABASE" >/dev/null ||
  die "$SERVICE is not accepting connections — check '$COMPOSE_BIN -f $COMPOSE_FILE ps $SERVICE'"

step "1/4 stop the writers"
cat <<EOF
The api and worker write to this database. Stop them before restoring, or the restore races a live
ledger write (and DROP SCHEMA can block on their locks):
  $COMPOSE_BIN -f $COMPOSE_FILE stop api worker
EOF
# Interactive runs get an explicit go-ahead; CI/piped runs must have stopped the writers already.
if [ -t 0 ]; then
  printf 'Press Enter once api and worker are stopped (Ctrl-C aborts)... '
  read -r _ || true
fi

step "2/4 drop and recreate the public schema"
psql_command 'DROP SCHEMA IF EXISTS public CASCADE;' >/dev/null
psql_command 'CREATE SCHEMA public;' >/dev/null
log "schema public is empty"

step "3/4 load $DUMP_FILE"
if [ "$VERBOSE" = "1" ]; then
  gunzip -c "$DUMP_FILE" | psql_file
else
  # psql writes errors to stderr; stdout is per-statement chatter we do not need.
  gunzip -c "$DUMP_FILE" | psql_file >/dev/null
fi
log "dump loaded"

step "4/4 row counts"
# Counts come from the restored data, not from pg_stat (which needs ANALYZE to be accurate).
# Only tables that exist in this dump are counted, so an older dump does not make the step fail.
EXISTING_TABLES="$(psql_command "SELECT relname FROM pg_stat_user_tables ORDER BY relname;")"
for table in user api_keys ledger_entries holds usage_records payment_intents; do
  if grep -qx "$table" <<<"$EXISTING_TABLES"; then
    printf '  %-18s %s\n' "$table" "$(psql_command "SELECT count(*) FROM \"$table\";")"
  else
    printf '  %-18s (absent in this dump)\n' "$table"
  fi
done

cat <<EOF

--- restore summary ---
RESULT: dump loaded. This is data, not yet a working platform — finish these steps in order:

  1. migrate        pnpm db:migrate
                    (a dump taken before a schema change is missing the newer migrations)
  2. start writers  $COMPOSE_BIN -f $COMPOSE_FILE start api worker
  3. readiness      curl -fsS $BASE_URL/readyz
                    expect status "ready", databaseReachable:true, redisReachable:true
  4. billed request ./scripts/smoke.sh
                    one signup -> key -> chat round trip; proves the ledger accepts writes
  5. reconcile      curl -fsS $BASE_URL/admin/reconciliation
                    expect matched:true (unknown review rows mean the dump or the ledger is stale)

If the restore was a drill, record it in docs/operations/runbooks/backup-restore.md §Drill log.
If any step fails: docs/operations/runbooks/backup-restore.md §Failure path — restore the previous
dump rather than debugging on the only copy.
EOF
