#!/usr/bin/env bash
# Chaos drill — Redis outage.
#
# Manual, opt-in drill. It stops the Redis service for one round trip and proves that the API
# degrades the way the runbook says it should:
#
#   /readyz      flips to degraded (redisReachable:false) within READY_TIMEOUT seconds
#   /healthz     stays ok (liveness must not depend on Redis)
#   /v1/models   keeps answering — the limiter fails open, so no 429 and no 5xx
#   recovery     /readyz is ready again within RESTART_TIMEOUT seconds after restart
#
# Safety rules baked in:
#   * only the container named by SERVICE is touched, and only with `stop` / `start`
#     (never `down`, never `rm`, never `-v`), so no volume and no data is destroyed;
#   * Postgres is never stopped, restarted or queried with a write. The script only reads
#     `/readyz`, `/healthz` and `/v1/models` over HTTP — no money path, no ledger writes;
#   * it must be asked for explicitly: CHAOS_CONFIRM=1. DRY_RUN=1 prints the plan and exits;
#   * a non-local BASE_URL needs ALLOW_REMOTE=1, so a copy/paste cannot yank Redis out of prod;
#   * a trap restarts Redis even if the drill aborts halfway.
#
# Usage:
#   CHAOS_CONFIRM=1 ./scripts/chaos.sh
#   DRY_RUN=1 ./scripts/chaos.sh
#   BASE_URL=http://localhost:3000 API_KEY=sk_ullm_... CHAOS_CONFIRM=1 ./scripts/chaos.sh
#
# Env:
#   BASE_URL            default http://localhost:3000
#   API_KEY             optional; when set, /v1/models must answer 200 (else 401 is accepted)
#   COMPOSE_FILE        default infra/docker/compose/docker-compose.yml
#   SERVICE             default redis
#   COMPOSE_BIN         default "docker compose"
#   READY_TIMEOUT       seconds to observe redisReachable:false, default 5
#   RESTART_TIMEOUT     seconds to observe recovery, default 30
#   CHAOS_CONFIRM=1     required to actually stop anything
#   DRY_RUN=1           print the plan only
#   ALLOW_REMOTE=1      allow a BASE_URL that is not localhost
#
# Runbook: docs/operations/runbooks/chaos-drill.md
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

BASE_URL="${BASE_URL:-http://localhost:3000}"
API_KEY="${API_KEY:-}"
COMPOSE_FILE="${COMPOSE_FILE:-$REPO_ROOT/infra/docker/compose/docker-compose.yml}"
SERVICE="${SERVICE:-redis}"
COMPOSE_BIN="${COMPOSE_BIN:-docker compose}"
READY_TIMEOUT="${READY_TIMEOUT:-5}"
RESTART_TIMEOUT="${RESTART_TIMEOUT:-30}"
ALLOW_REMOTE="${ALLOW_REMOTE:-0}"
DRY_RUN="${DRY_RUN:-0}"
CHAOS_CONFIRM="${CHAOS_CONFIRM:-0}"

STOPPED=0
FAILURES=0

log() { printf '%s\n' "$*"; }
step() { printf '\n=== %s\n' "$*"; }
pass() { printf 'PASS: %s\n' "$*"; }
fail() { printf 'FAIL: %s\n' "$*" >&2; FAILURES=$((FAILURES + 1)); }
die() { printf 'ABORT: %s\n' "$*" >&2; exit 1; }

compose() {
  # Word-split COMPOSE_BIN on purpose so "docker compose" and "podman compose" both work.
  # shellcheck disable=SC2086
  $COMPOSE_BIN -f "$COMPOSE_FILE" "$@"
}

# Read one field out of a JSON document: `jsonpath checks.redisReachable`.
jsonpath() {
  python3 -c '
import json, sys
node = json.load(sys.stdin)
for part in sys.argv[1].split("."):
    if part:
        node = node[part]
print(node if isinstance(node, str) else json.dumps(node))
' "$1"
}

http_get() { # $1 = path, echoes "<body>\n<status>"
  local path="$1" body status
  local args=(-sS --max-time 5)
  if [ -n "$API_KEY" ]; then args+=(-H "authorization: Bearer $API_KEY"); fi
  body="$(curl "${args[@]}" -w '\n%{http_code}' "$BASE_URL$path" || true)"
  status="${body##*$'\n'}"
  printf '%s\n%s' "${body%$'\n'*}" "${status:-000}"
}

body_of() { printf '%s' "${1%$'\n'*}"; }
status_of() { printf '%s' "${1##*$'\n'}"; }

readyz() { http_get /readyz; }

# Polls /readyz until checks.redisReachable equals $1, or the deadline passes.
await_redis_reachable() { # $1 expected ("true"/"false"), $2 timeout seconds
  local expected="$1" timeout="$2" deadline=$((SECONDS + $2)) response value
  while [ "$SECONDS" -le "$deadline" ]; do
    response="$(readyz)"
    if [ "$(status_of "$response")" = "200" ]; then
      value="$(body_of "$response" | jsonpath checks.redisReachable 2>/dev/null || echo '"unknown"')"
      [ "$value" = "$expected" ] && return 0
    fi
    sleep 0.5
  done
  return 1
}

restore_redis() {
  if [ "$STOPPED" = "1" ]; then
    log "restoring $SERVICE (trap)"
    compose start "$SERVICE" >/dev/null 2>&1 || log "WARN: could not start $SERVICE — do it by hand"
    STOPPED=0
  fi
}
trap 'restore_redis' EXIT

# --- preflight -------------------------------------------------------------------------------
step "preflight"
[ -f "$COMPOSE_FILE" ] || die "compose file not found: $COMPOSE_FILE"
command -v curl >/dev/null || die "curl is required"
command -v python3 >/dev/null || die "python3 is required (JSON parsing)"

case "$BASE_URL" in
  http://localhost*|http://127.0.0.1*|http://[::1]*) ;;
  *)
    [ "$ALLOW_REMOTE" = "1" ] || die "BASE_URL=$BASE_URL is not local; set ALLOW_REMOTE=1 to drill a remote host"
    ;;
esac

log "BASE_URL     $BASE_URL"
log "COMPOSE_FILE $COMPOSE_FILE"
log "SERVICE      $SERVICE"
log "API_KEY      $([ -n "$API_KEY" ] && echo 'set (expecting /v1/models 200)' || echo 'unset (expecting 401)')"
log "READY_TIMEOUT ${READY_TIMEOUT}s / RESTART_TIMEOUT ${RESTART_TIMEOUT}s"

if [ "$DRY_RUN" = "1" ]; then
  cat <<EOF

DRY RUN — would do:
  1. GET /readyz                      expect status ready, redisReachable true
  2. GET /v1/models                   record baseline status
  3. $COMPOSE_BIN -f $COMPOSE_FILE stop $SERVICE
  4. poll GET /readyz                 expect redisReachable false within ${READY_TIMEOUT}s
     GET /healthz                     expect still ok (liveness != readiness)
     GET /v1/models                   expect no 429 and no 5xx (limiter fails open)
  5. $COMPOSE_BIN -f $COMPOSE_FILE start $SERVICE
  6. poll GET /readyz                 expect ready again within ${RESTART_TIMEOUT}s
Postgres is never stopped, and no request in this drill writes money.
EOF
  exit 0
fi

[ "$CHAOS_CONFIRM" = "1" ] || die "this drill stops a container; re-run with CHAOS_CONFIRM=1 (or DRY_RUN=1 to see the plan)"

step "1/6 baseline readiness"
baseline="$(readyz)"
[ "$(status_of "$baseline")" = "200" ] || die "/readyz is not answering 200 (got $(status_of "$baseline")) — fix that before drilling"
[ "$(body_of "$baseline" | jsonpath checks.redisReachable)" = "true" ] || die "redis is already unreachable; this is an incident, not a drill (see hold-leak / db-failover runbooks)"
[ "$(body_of "$baseline" | jsonpath checks.databaseReachable)" = "true" ] || die "database is already unreachable; stop and treat it as an incident"
[ "$(body_of "$baseline" | jsonpath status)" = "ready" ] || die "/readyz is not 'ready' at baseline"
pass "baseline: /readyz ready, redis + database reachable"

step "2/6 baseline /v1/models"
models_baseline="$(http_get /v1/models)"
models_baseline_status="$(status_of "$models_baseline")"
if [ -n "$API_KEY" ]; then
  [ "$models_baseline_status" = "200" ] || fail "/v1/models returned $models_baseline_status with API_KEY set (expected 200)"
else
  case "$models_baseline_status" in
    200|401|403) : ;;
    *) fail "/v1/models returned $models_baseline_status at baseline" ;;
  esac
fi
[ "$FAILURES" -eq 0 ] || die "/v1/models is not healthy at baseline"
pass "baseline: /v1/models answered $models_baseline_status"

step "3/6 stop $SERVICE"
compose stop "$SERVICE" >/dev/null || die "could not stop $SERVICE via '$COMPOSE_BIN -f $COMPOSE_FILE'"
STOPPED=1
started_epoch=$SECONDS
pass "$SERVICE stopped"

step "4/6 degraded window"
if await_redis_reachable '"false"' "$READY_TIMEOUT"; then
  pass "/readyz reported redisReachable:false after $((SECONDS - started_epoch))s (limit ${READY_TIMEOUT}s)"
else
  fail "/readyz still reports redisReachable:true ${READY_TIMEOUT}s after $SERVICE stopped"
fi

degraded="$(readyz)"
degraded_body="$(body_of "$degraded")"
block_failures="$FAILURES"
[ "$(status_of "$degraded")" = "200" ] || fail "/readyz answered $(status_of "$degraded") while degraded (probe must stay 200 and report the failure in the body)"
[ "$(printf '%s' "$degraded_body" | jsonpath status)" = "degraded" ] || fail "/readyz status is not 'degraded' during the Redis outage"
[ "$(printf '%s' "$degraded_body" | jsonpath checks.databaseReachable)" = "true" ] || fail "/readyz reports databaseReachable:false — Postgres was not supposed to move"
[ "$(printf '%s' "$degraded_body" | jsonpath checks.redisReachable)" = "false" ] || fail "/readyz does not report redisReachable:false"
if [ "$FAILURES" -eq "$block_failures" ]; then
  pass "/readyz body: status degraded, databaseReachable true, redisReachable false"
fi

block_failures="$FAILURES"
health="$(http_get /healthz)"
[ "$(status_of "$health")" = "200" ] || fail "/healthz answered $(status_of "$health") during the Redis outage (liveness must not depend on Redis)"
if [ "$FAILURES" -eq "$block_failures" ]; then
  pass "/healthz stayed ok: process alive, readiness separately reported"
fi

models_degraded="$(http_get /v1/models)"
models_degraded_status="$(status_of "$models_degraded")"
case "$models_degraded_status" in
  429) fail "/v1/models returned 429 with Redis down — the limiter did not fail open" ;;
  5??) fail "/v1/models returned $models_degraded_status with Redis down — a cache outage must not take the API down" ;;
  000) fail "/v1/models did not answer at all with Redis down (curl status 000)" ;;
  *)
    pass "/v1/models still answered $models_degraded_status with Redis down (fail-open limiter, no 429/5xx)"
    ;;
esac

step "5/6 restart $SERVICE"
restart_epoch=$SECONDS
compose start "$SERVICE" >/dev/null || fail "could not start $SERVICE"
STOPPED=0
if await_redis_reachable '"true"' "$RESTART_TIMEOUT"; then
  pass "redis reachable again $((SECONDS - restart_epoch))s after restart (limit ${RESTART_TIMEOUT}s); drill total $((SECONDS - started_epoch))s"
else
  fail "redis still unreachable ${RESTART_TIMEOUT}s after restart — see the provider-outage / db-failover runbooks, this is now a real incident"
fi

step "6/6 recovery assertions"
recovered="$(readyz)"
recovered_body="$(body_of "$recovered")"
[ "$(status_of "$recovered")" = "200" ] || fail "/readyz answered $(status_of "$recovered") after recovery"
[ "$(printf '%s' "$recovered_body" | jsonpath status)" = "ready" ] || fail "/readyz status is not 'ready' after recovery"
[ "$(printf '%s' "$recovered_body" | jsonpath checks.databaseReachable)" = "true" ] || fail "databaseReachable:false after recovery"

models_recovered_status="$(status_of "$(http_get /v1/models)")"
case "$models_recovered_status" in
  200|401|403) pass "/v1/models answered $models_recovered_status after recovery" ;;
  *) fail "/v1/models returned $models_recovered_status after recovery" ;;
esac

printf '\n--- drill summary ---\n'
if [ "$FAILURES" -eq 0 ]; then
  printf 'RESULT: PASS — Redis down degraded readiness only; the API kept serving; recovery observed.\n'
  printf 'Record the run in docs/operations/runbooks/chaos-drill.md (date, durations, anomalies).\n'
  exit 0
fi
printf 'RESULT: FAIL — %s assertion(s) failed. Do not close the drill: capture the /readyz body and\n' "$FAILURES"
printf 'the api logs, then follow docs/operations/runbooks/chaos-drill.md §7.\n'
exit 1
