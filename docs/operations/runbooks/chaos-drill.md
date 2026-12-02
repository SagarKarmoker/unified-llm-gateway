# Runbook — Chaos drill (Redis outage)

**Type:** planned drill, not an incident response. **Severity budget:** Sev3 while it runs.
**Driver:** `scripts/chaos.sh` — manual, opt-in, one service, one round trip.
**Related:** [hold-leak](./hold-leak.md) · [ledger-mismatch](./ledger-mismatch.md) ·
[payments-ipn-failure](./payments-ipn-failure.md) · [09-operations.md §3](../../09-operations.md#3-runbooks)

## 1. What the drill proves

Redis is not on the money path, but it is on the availability path: per-IP and per-key rate limiting
both read buckets from it. The drill stops Redis for a few seconds and shows that the platform
degrades the way it is designed to:

| Signal | Expected during the outage | Why it matters |
|---|---|---|
| `GET /readyz` body | `status: "degraded"`, `redisReachable: false`, `databaseReachable: true` | readiness must name the broken dependency, not go blind |
| `GET /readyz` HTTP status | still `200` (the failure is in the body) | the probe is a report, alerting parses the body — see §5 |
| `GET /healthz` | `200` | liveness must not depend on Redis, or every Redis blip restarts the API |
| `GET /v1/models` | `200` with a key, `401` without — never `429`, never `5xx` | the limiter fails open, so a cache outage cannot take down the API |
| `GET /readyz` after restart | `status: "ready"`, `redisReachable: true` | the client recovers without an API restart |
| Ledger | untouched | the drill makes no money-path request and writes no Postgres row |

The second half is the negative claim: no request is lost, no balance moves, no hold is created or
reaped. That is why the script only issues `GET /readyz`, `GET /healthz` and `GET /v1/models`.

## 2. Preconditions

Stop and reschedule if any of these is false:

1. No active incident, no open Sev1/Sev2, no payment reconciliation mismatch pending.
2. The ledger invariant holds platform-wide: `GET /admin/reconciliation` returns `matched: true`.
3. `GET /readyz` is `ready` with `redisReachable: true` **before** starting (the script enforces it).
4. You know what else shares that Redis: the worker scheduler, the rate-limit buckets, the settings
   cache. All three tolerate the outage, but the buckets reset.
5. Trained on the local compose stack first. Production only with a second person watching.
6. Announce the window in the ops channel with start time and expected duration (≤ 2 min).

## 3. How to run it

### Local (default)

```bash
# show the plan without touching anything
DRY_RUN=1 ./scripts/chaos.sh

# run it: API on :3000, redis container from the dev compose file
CHAOS_CONFIRM=1 ./scripts/chaos.sh

# with a key, so /v1/models must answer 200 instead of 401
API_KEY="sk_ullm_..." CHAOS_CONFIRM=1 ./scripts/chaos.sh
```

The API must already be running (`pnpm dev`) against the dev compose stack, otherwise there is
nothing to observe. `scripts/chaos.sh` only needs `curl`, `python3` and `docker compose`.

### Other targets

```bash
# production compose, same service name
COMPOSE_FILE=infra/docker/compose/docker-compose.prod.yml \
  BASE_URL=https://api.example.com ALLOW_REMOTE=1 CHAOS_CONFIRM=1 ./scripts/chaos.sh

# a differently named service, longer recovery budget
SERVICE=cache READY_TIMEOUT=5 RESTART_TIMEOUT=60 CHAOS_CONFIRM=1 ./scripts/chaos.sh
```

| Env | Default | Meaning |
|---|---|---|
| `BASE_URL` | `http://localhost:3000` | where the probes are read from |
| `API_KEY` | unset | when set, `/v1/models` must answer `200`; when unset, `401` is accepted |
| `COMPOSE_FILE` | `infra/docker/compose/docker-compose.yml` | compose file that owns the service |
| `SERVICE` | `redis` | the container to stop |
| `COMPOSE_BIN` | `docker compose` | override for podman/docker-compose v1 |
| `READY_TIMEOUT` | `5` | seconds allowed for `redisReachable:false` |
| `RESTART_TIMEOUT` | `30` | seconds allowed for recovery |
| `CHAOS_CONFIRM` | `0` | must be `1` to stop anything |
| `DRY_RUN` | `0` | print the plan and exit |
| `ALLOW_REMOTE` | `0` | required when `BASE_URL` is not localhost |

### Safety rails in the script

- Only `compose stop <SERVICE>` and `compose start <SERVICE>`. Never `down`, `rm`, or `-v`, so no
  volume is removed and no data is destroyed.
- Postgres is never stopped, restarted or written to.
- An `EXIT` trap restarts the service even if the drill aborts halfway (`Ctrl-C`, failed assertion).
- A non-local `BASE_URL` needs `ALLOW_REMOTE=1`, so a copy-paste cannot pull Redis out of production
  by accident.
- It refuses to start unless the platform is already `ready` with a reachable database — a drill on
  a broken system produces noise, not evidence.

### Manual equivalent (no script)

For a platform where the compose commands do not apply, do the same five steps by hand and record
the same signals:

1. `curl -s $BASE_URL/readyz` → note `status`, `redisReachable`, `databaseReachable`.
2. Stop Redis your usual way (container, managed failover, network policy).
3. Poll `/readyz` every 0.5 s for up to 5 s → `redisReachable:false`, `status:"degraded"`,
   `databaseReachable:true`.
4. `curl -si $BASE_URL/healthz` (200) and `curl -s $BASE_URL/v1/models` (200/401, never 429/5xx).
5. Start Redis and poll `/readyz` until `ready` again within 30 s.

## 4. Pass / fail

The drill passes when every row below is true. The script exits `0` and prints `RESULT: PASS`.

| # | Assertion | Observed as |
|---|---|---|
| 1 | baseline ready, redis + db reachable | step 1/6 `PASS` |
| 2 | baseline `/v1/models` healthy | step 2/6 `PASS` |
| 3 | `redisReachable:false` within `READY_TIMEOUT` | step 4/6 `PASS` with elapsed seconds |
| 4 | `/readyz` still `200`, body `degraded`, db still reachable | step 4/6 `PASS` |
| 5 | `/healthz` still `200` | step 4/6 `PASS` |
| 6 | `/v1/models` not `429` and not `5xx` | step 4/6 `PASS` with the status code |
| 7 | recovery to `ready` within `RESTART_TIMEOUT` | step 5/6 `PASS` |
| 8 | `/v1/models` healthy after recovery | step 6/6 `PASS` |

Anything else is a failure. The three that mean "the design is wrong, not the environment":

- `/v1/models` returns `429` or `5xx` while Redis is down → something on the request path treats the
  cache as required. That is a Sev2 code fix, not a drill re-run.
- `/healthz` stops answering → liveness is coupled to Redis; an orchestrator would restart-loop the
  API during a cache blip.
- `redisReachable` stays `true` while Redis is stopped → the probe is lying, and every future
  Redis incident will be discovered by users instead of by the probe.

## 5. Expected timeline and interpretation

```
t+0.0s   compose stop redis
t+0.1s   /healthz          200            (process is fine)
t+0.5s   /readyz           redisReachable:false, status:degraded   (first poll or second)
t+0.5s   /v1/models        200/401        (limiter fails open, no 429)
t+~2s    compose start redis
t+~3s    /readyz           redisReachable:true, status:ready
```

Two things to know while reading the output:

- **`/readyz` returns HTTP 200 even when degraded.** The verdict is in the body
  (`status`, `checks.redisReachable`). Anything that watches `/readyz` must parse those fields; a
  status-code-only probe would never notice a wedged cache. If you rely on such a probe, fix it
  before the next drill.
- **Rate limits are off while Redis is down** (fail-open). The drill is seconds long and read-only,
  but a real Redis outage is an abuse window: if `redisReachable:false` lasts longer than a few
  minutes outside a drill, add an edge-level limit at the proxy and note it in the postmortem.

## 6. When to stop (abort criteria)

Abort immediately — the script's trap restarts Redis, then follow the linked incident runbook:

1. Any ledger/reconciliation alarm fires during the drill (`ledger-mismatch`).
2. `databaseReachable` turns `false`, or Postgres latency/lock waits spike. The drill proves Redis
   tolerance; a database problem is a different incident (`db-failover`).
3. `/v1/models` returns `5xx` for more than a few seconds, or the error rate stops being traceable
   to the drill.
4. The API process restarts, or `/healthz` fails twice in a row.
5. A real payment IPN backlog appears (`payments-ipn-failure`) — money work outranks drills.
6. Recovery does not happen within `RESTART_TIMEOUT` after Redis restarts. Stop drilling, treat it
   as a live incident: check the Redis container logs, then restart the API to force a reconnect.
7. Someone outside the drill reports a user-visible failure.
8. You are drilling production without a second person present, or without an announced window.

Never "run it once more to see" after a failure. One clean pass or one investigated failure per
sitting.

## 7. Verification after the drill

1. `GET /readyz` → `ready`, `redisReachable: true`, `databaseReachable: true`.
2. `GET /admin/reconciliation` → `matched: true` (the drill should not have moved anything; if it
   did, go to `ledger-mismatch`).
3. Spot-check that no new stale holds appeared:
   `SELECT count(*) FROM holds WHERE status = 'open' AND created_at < now() - interval '15 minutes';`
   (expect the same number as before the drill).
4. `docker compose -f "$COMPOSE_FILE" ps` (or your platform's equivalent) shows the service healthy
   again. Confirm the container was `start`ed, not recreated, and that no volume was touched.
5. Worker logs show the next tick succeeded (`task_done`); a `task_skipped` right around the drill
   window is expected and fine.

## 8. Follow-up

- Append a row to the drill log below in the same PR as any fix.
- If the drill failed on assertions 4–6 (§4), open a Sev2 with the `/readyz` body and the api log
  slice, and add a regression test before the fix (tests fail first).
- If it failed on recovery, capture ioredis' reconnect behaviour in the postmortem: the current
  client (`RedisConnection`, `maxRetriesPerRequest: 1`, `lazyConnect: true`) is expected to
  reconnect on its own; if it does not, that is a defect in the client wrapper.
- Review on a cadence: once per sprint locally, once per month against staging, once per quarter
  against production (paired with the backup-restore drill in
  [09-operations.md §5.1](../../09-operations.md#51-operating-cadence)).

### Drill log

| Date | Target | Driver | `redisReachable:false` in | Recovery in | Ledger moved? | Result | Notes |
|---|---|---|---|---|---|---|---|
| _append one row per drill_ | local compose / staging / prod | human / `scripts/chaos.sh` | e.g. 0.6 s (limit 5 s) | e.g. 2.4 s (limit 30 s) | no | PASS / FAIL | link the incident or PR if anything was fixed |
