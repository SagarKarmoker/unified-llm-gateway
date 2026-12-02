#!/usr/bin/env bash
# Backup — logical `pg_dump` of the gateway database, gzipped and verified.
#
# Runs `pg_dump` *inside* the compose Postgres service, so it works the same on a laptop and on the
# production VM (where Postgres publishes no port). The dump streams straight through gzip into a
# timestamped file; nothing is written to stdout but the summary.
#
# Safety and hygiene baked in:
#   * no credential is ever passed on a command line or printed: pg_dump talks to the local socket
#     inside the container, where the postgres image trusts local connections;
#   * `umask 077`: a dump is customer data and must not be world-readable;
#   * the partial file is deleted on failure, so an interrupted dump cannot be mistaken for a good
#     one by the restore step;
#   * the result is verified (non-empty, gzip integrity, pg_dump header) before it is reported OK;
#   * the directory is made self-ignoring (`.gitignore` with `*`) so a dump cannot be committed.
#
# Usage:
#   ./scripts/backup.sh                       # prod compose file (default), ./backups
#   BACKUP_DIR=/var/backups/gateway ./scripts/backup.sh
#   COMPOSE_FILE=infra/docker/compose/docker-compose.yml ./scripts/backup.sh   # local dev stack
#   DRY_RUN=1 ./scripts/backup.sh             # print the plan, touch nothing
#
# Env:
#   BACKUP_DIR     default ./backups (relative to the current directory)
#   COMPOSE_FILE   default infra/docker/compose/docker-compose.prod.yml
#   SERVICE        default postgres
#   COMPOSE_BIN    default "docker compose"
#   PGUSER         default gateway
#   PGDATABASE     default gateway
#   DRY_RUN=1      print the plan only
#
# Runbook: docs/operations/runbooks/backup-restore.md
set -euo pipefail

umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

BACKUP_DIR="${BACKUP_DIR:-./backups}"
COMPOSE_FILE="${COMPOSE_FILE:-$REPO_ROOT/infra/docker/compose/docker-compose.prod.yml}"
SERVICE="${SERVICE:-postgres}"
COMPOSE_BIN="${COMPOSE_BIN:-docker compose}"
PGUSER="${PGUSER:-gateway}"
PGDATABASE="${PGDATABASE:-gateway}"
DRY_RUN="${DRY_RUN:-0}"

log() { printf '%s\n' "$*"; }
step() { printf '\n=== %s\n' "$*"; }
die() { printf 'ABORT: %s\n' "$*" >&2; exit 1; }

compose() {
  # Word-split COMPOSE_BIN on purpose so "docker compose" and "podman compose" both work.
  # shellcheck disable=SC2086
  $COMPOSE_BIN -f "$COMPOSE_FILE" "$@"
}

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_FILE="$BACKUP_DIR/gateway-$TIMESTAMP.sql.gz"

step "preflight"
[ -f "$COMPOSE_FILE" ] || die "compose file not found: $COMPOSE_FILE"
command -v gzip >/dev/null || die "gzip is required"
command -v "$(printf '%s' "$COMPOSE_BIN" | cut -d' ' -f1)" >/dev/null ||
  die "'$COMPOSE_BIN' is required"
log "COMPOSE_FILE $COMPOSE_FILE"
log "SERVICE      $SERVICE"
log "BACKUP_FILE  $BACKUP_FILE"
log "DATABASE     user=$PGUSER db=$PGDATABASE (no credentials are read or printed)"

if [ "$DRY_RUN" = "1" ]; then
  cat <<EOF

DRY RUN — would do:
  1. mkdir -p $BACKUP_DIR
  2. $COMPOSE_BIN -f $COMPOSE_FILE exec -T $SERVICE pg_dump -U $PGUSER -d $PGDATABASE \\
       --no-owner --no-privileges --clean --if-exists | gzip -c > $BACKUP_FILE
  3. verify: file non-empty, gzip -t passes, pg_dump header present
  4. print the file size
Nothing is written and the database is only read.
EOF
  exit 0
fi

mkdir -p "$BACKUP_DIR"
# A dump is customer data: keep the directory out of git without relying on the root .gitignore.
if [ ! -f "$BACKUP_DIR/.gitignore" ]; then
  printf '*\n' >"$BACKUP_DIR/.gitignore"
fi

# Fail fast and loudly if the service is not up: an error from pg_dump inside a stop container is
# hard to read, and an "empty backup" is the one failure this script must never report as success.
step "1/3 check $SERVICE is reachable"
compose exec -T "$SERVICE" pg_isready -U "$PGUSER" -d "$PGDATABASE" >/dev/null ||
  die "$SERVICE is not accepting connections — check '$COMPOSE_BIN -f $COMPOSE_FILE ps $SERVICE'"
log "$SERVICE is accepting connections"

step "2/3 pg_dump | gzip -> $BACKUP_FILE"
cleanup_partial() {
  if [ -f "$BACKUP_FILE" ]; then
    rm -f "$BACKUP_FILE"
    log "removed the partial dump"
  fi
}
# pipefail (set above) means a failing pg_dump fails the pipeline instead of producing a truncated
# gzip that would still look "non-empty". --clean --if-exists makes the dump self-contained for a
# manual `gunzip -c | psql` recovery; --no-owner/--no-privileges makes it portable to another role.
if ! compose exec -T "$SERVICE" pg_dump \
  -U "$PGUSER" -d "$PGDATABASE" \
  --no-owner --no-privileges --clean --if-exists |
  gzip -c >"$BACKUP_FILE"; then
  cleanup_partial
  die "pg_dump failed — the database was not backed up"
fi

step "3/3 verify"
[ -s "$BACKUP_FILE" ] || {
  cleanup_partial
  die "dump is empty — refusing to report a backup"
}
gzip -t "$BACKUP_FILE" 2>/dev/null || {
  cleanup_partial
  die "dump is not a valid gzip stream"
}
gunzip -c "$BACKUP_FILE" | head -5 | grep -q 'PostgreSQL database dump' || {
  cleanup_partial
  die "dump does not look like a pg_dump file (header missing)"
}

SIZE_BYTES="$(wc -c <"$BACKUP_FILE" | tr -d ' ')"
SIZE_HUMAN="$(du -h "$BACKUP_FILE" | cut -f1)"

printf '\n--- backup summary ---\n'
printf 'RESULT: OK\n'
printf 'file:  %s\n' "$BACKUP_FILE"
printf 'size:  %s (%s bytes)\n' "$SIZE_HUMAN" "$SIZE_BYTES"
printf 'next:  copy it off the host (object storage / another volume), then keep the last N days.\n'
printf 'verify: ./scripts/restore.sh %s   (needs RESTORE_CONFIRM=1, on a disposable target)\n' "$BACKUP_FILE"
