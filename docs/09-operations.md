# 09 — Operations (P6) & Improvement (P7)

**Phase:** P6 / P7 · **Owner:** Ops / Tech Lead · **Entry:** first production release

- [← Prev](./08-release.md) · [Index](./index.md) · [Next →](./10-payments.md)

---

## 1. SLOs and alerting

| SLI | SLO | Alert |
|---|---|---|
| API success rate (excluding user 4xx) | ≥ 99.9% / 30d | burn-rate 2% per hour |
| Gateway overhead p95 | ≤ 80 ms | > 120 ms for 10 min |
| Streaming first-token p95 | ≤ 1.5 s | > 2.5 s for 10 min |
| Ledger reconciliation mismatches | 0 | any > 0 (page) |
| IPN processing lag | ≤ 60 s p95 | > 5 min (page) |
| Negative balances | 0 | any (page) |
| Provider error rate per provider | < 5% | circuit breaker opens |

SLOs trace back to [01-overview.md §4](./01-overview.md#4-non-functional-targets). Changing a
target means changing both documents.

---

## 2. Dashboards

- **Gateway RED**: rate, errors, duration by model/provider/status.
- **Provider health**: error rate, latency, circuit state, quota consumption.
- **Credit & ledger**: holds, settles, balance distribution, mismatch counter, daily volume.
- **Payments funnel**: invoices created → paid → IPN received → credited → review queue depth.
- **Platform**: Postgres (connections, slow queries, locks), Redis (memory, evictions), node basics.

Dashboards live in the observability tool and are linked from this document when created.

---

## 2.1 Scheduled jobs (worker)

`apps/worker` runs the periodic jobs; it is a separate process so the api never blocks on
maintenance work. Jobs never overlap themselves — a tick during a long run is skipped and logged.

### Rate limits and metrics access

- Per-IP: `RATE_LIMIT_IP_BURST` (120) / `RATE_LIMIT_IP_PER_MINUTE` (600), applied **before** body
  parsing and auth, keyed by `cf-connecting-ip` → first `X-Forwarded-For` hop → socket address.
  Trusting those headers is only safe behind Cloudflare/the reverse proxy (TD-38). In development
  (`NODE_ENV !== production`) loopback traffic bypasses the IP bucket so smoke/load runs measure the
  billed path; production never bypasses.
- Per-key **and per-IP**: admin-editable in `platform_settings` (`rateLimitBurst`,
  `rateLimitPerMinute`, `rateLimitIpBurst`, `rateLimitIpPerMinute`); per-key is enforced by
  `RateLimitGuard`, per-IP by the pre-auth middleware with the same 15 s settings cache.
- Admin routes use their own session bucket (`rateLimitAdminBurst` / `rateLimitAdminPerMinute`,
  default 30/120) after the role check; the NowPayments IPN has an IP bucket
  (`rateLimitIpnBurst` / `rateLimitIpnPerMinute`, default 30/60) that runs before HMAC verification.
- Headers are standard: `RateLimit-Limit`/`RateLimit-Remaining`/`RateLimit-Reset` describe the
  sustained per-minute budget; burst state stays in `X-RateLimit-Burst-Limit`/`-Remaining`.
- `ipnMaxAgeSeconds` (default 3600, `0` disables) rejects signed IPN events whose newest
  `created_at`/`updated_at` is older than the window; exact redelivery is still a no-op via the
  unique event id.
- `/metrics` requires `x-metrics-token` when `METRICS_TOKEN` is set; leave it unset only on a
  network-restricted deployment.
- `TRUST_PROXY_HEADERS=true` is correct **only** behind Cloudflare/the tunnel, which overwrite
  `cf-connecting-ip`/`X-Forwarded-For`. Set it `false` for a directly exposed API, otherwise a
  client can rotate forged headers to get fresh buckets.
- `/readyz` pings Postgres (1 s) and Redis (500 ms) and reports `databaseReachable` /
  `redisReachable` plus the provider count; config-only readiness is no longer accepted.

| Job | Default interval | Env | Does |
|---|---|---|---|
| `holds.reap` | 5 min | `WORKER_REAP_INTERVAL_MS`, `WORKER_HOLD_TTL_MS` | settles abandoned holds at 0 + audit |
| `reconcile.internal` | 60 min | `WORKER_RECONCILE_INTERVAL_MS` | credited-event↔ledger join, orphans, stale intents/holds |
| `reconcile.provider` | 60 min | `WORKER_RECONCILE_INTERVAL_MS` | read-only status/amount diff against the payment provider |
| `payments.expire` | 60 min | `WORKER_RECONCILE_INTERVAL_MS`, `WORKER_INTENT_TTL_MS` | closes unpaid intents (a late IPN is still credited) |

Start it with `pnpm dev:worker` locally, or the `worker` service in
`infra/docker/compose/docker-compose.prod.yml`. Logs are JSON (`worker_started`, `task_done`,
`task_failed`, `task_skipped`); alert on `task_failed` and on repeated `task_skipped`.

## 2.2 Latency budget and benchmark

**Budget:** the gateway adds **≤ 80 ms at p97.5** over the provider on `POST /v1/chat/completions`
(TD-36/TD-42; the SLO table above quotes the same budget at p95 — the harness gates the stricter
p97.5 so a passing run also satisfies the SLO). Every measurement counts including auth, rate limit,
hold, provider round trip and settle — there is no separate "gateway time" clock in the app.

**Harness:** `scripts/bench.mjs` (zero dependencies, node only). It drives the real billed path with
keep-alive connections and reports p50/p95/p97.5/p99, mean, max, throughput, error rate and the
error distribution. Requests go to the mock provider (`mock/echo` by default), so no external
provider latency, no external call and no spend is involved. Because the mock returns immediately,
the measured distribution is the gateway's own overhead — the number the NFR is about.

**Run it on a quiet host/VM** (laptop timings swing ±40%, TD-42, so they are indicative only):

1. Check no other agent, build, test run, `pnpm dev:web` or `docker compose build` is running on the
   host; a single busy core invalidates p97.5. On the VM use the same size as production (ADR-0007).
2. Start the API alone (`pnpm dev` locally, the `api` service in the prod compose on the VM) with the
   catalog seeded (`pnpm catalog:seed`) and `mock/echo` available.
3. Create a key with credit and raise the per-key limits for the run — the default bucket
   (`RATE_LIMIT_BURST=20`) throttles a benchmark and shows up as 429s, not as latency.
4. Measure three runs and keep the middle one; `--json` output is what the table below records.

```bash
# human-readable, 300 requests at concurrency 10, fails above the 80 ms p97.5 budget
GATEWAY_KEY=sk_ullm_... pnpm bench --iterations 300 --concurrency 10 --max-p97 80

# 30-second window, machine-readable (CI / evidence file)
GATEWAY_KEY=sk_ullm_... node scripts/bench.mjs --duration 30 --concurrency 20 --json > bench.json
```

| Flag | Default | Meaning |
|---|---|---|
| `--url` | `$API_URL` or `http://localhost:3000` | API base URL |
| `--key` | `$GATEWAY_KEY` | API key (required) |
| `--model` | `mock/echo` | Model alias to call |
| `--iterations` | 200 | Total requests; stops at whichever limit comes first |
| `--duration` | `0` (off) | Run for N seconds instead of a fixed count |
| `--concurrency` | 10 | In-flight requests |
| `--warmup` | 10 | Discarded requests before measuring |
| `--max-p97` | 80 | Fail when p97.5 exceeds this many ms |
| `--max-error-rate` | 0 | Allowed failed-request share in percent |
| `--timeout` | 30000 | Per-request timeout (ms) |

Exit codes: `0` pass · `1` budget or error-rate failure (also a failed warmup) · `2` usage error.
The run prints an `NFR comparison` block (budget, measured p97.5, headroom, verdict) so the output
can be pasted straight into a release note.

**Results** (fill in on the quiet VM; keep the row that produced the numbers):

| Date | Host | Commit | Model | Conc. | Requests | p50 | p95 | p97.5 | p99 | rps | Errors | ≤80 ms? |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| _placeholder — fill on the VM_ | single 4 GB VM (ADR-0007) | `<sha>` | `mock/echo` | 10 | 300 | — | — | — | — | — | 0 | pending |

A row is only evidence when the host was quiet, the error rate was 0, and the commit is recorded.

**Span telemetry (complements the percentiles).** The API keeps an AsyncLocalStorage span context
per request: a root `http` span plus cheap stage spans (`body_parse`, `response_write`). Auth, rate
limiting, the provider call and settlement are not instrumented yet (TD-15), so do not read the span
tree as a complete breakdown. Every completed span increments
`gateway_spans_total{name}` on `/metrics`. Setting `TRACE_SPANS=true` additionally emits one compact
`http_spans` log line per request (request id, route, total ms, span tree); leave it off in
production unless you are actively investigating latency.

---

### User access control

Admins manage platform accounts at `#/admin/users`. The API is `GET /admin/users` (search by name or
email, paged), `GET /admin/users/:id` (sessions, keys, recent usage), `PATCH /admin/users/:id`
(`role`, `disabled`, `reason`) and `POST /admin/users/:id/sessions/revoke`.

- Disabling blocks console sessions (the session guard returns `unauthorized` with a "disabled"
  message), rejects API keys on verification, and evicts the per-key verification cache so access
  stops within the request. Sessions and keys are kept so access can be restored.
- Every change writes an `admin.user.update` / `admin.user.sessions_revoke` audit row with the actor
  and the reason.
- Guard rails: an admin cannot disable or demote themselves, and the last enabled admin cannot be
  removed or disabled.
- `GET /admin/users/:id/adjustments` remains the money mutation; balances in the directory come from
  `ledger_accounts`, never a cached counter.

## 3. Runbooks

`docs/operations/runbooks/`:

| Runbook | Trigger |
|---|---|
| `provider-outage.md` | Circuit opens, provider 5xx spike |
| `payments-ipn-failure.md` | Webhook failures, lag > 5 min, uncredited payments |
| `ledger-mismatch.md` | Reconciler reports a difference |
| `hold-leak.md` | Stale `open` holds, reserved balance not returning |
| `stream-stall.md` | First-token p95 spike, connection growth |
| `db-failover.md` | Primary down, connection errors |
| `key-compromise.md` | Leaked key reported |
| `rate-limit-tuning.md` | Legit users throttled / abuse spike |
| `deploy-rollback.md` | Bad release |
| `chaos-drill.md` | Scheduled resilience drill (Redis outage) |
| `backup-restore.md` | Backup schedule, restore rehearsal |

All runbooks above exist in `docs/operations/runbooks/`; the chaos drill is manual
(`scripts/chaos.sh`, `CHAOS_CONFIRM=1`). A missing runbook is a launch blocker — keep this table and
the directory in sync.

Every runbook has: symptom → diagnosis → mitigation → verification → follow-up. A runbook with no
`verification` step is not a runbook.

---

## 4. Incident management

**Sev1** = money incorrect or API down → page immediately, open incident channel, 15-minute comms
cadence, **mitigate before root-cause**.

Process:

1. Declare severity and commander.
2. Communicate impact in user terms (requests failing, top-ups delayed, balances affected).
3. Mitigate (flag off, rollback, failover, manual credit with audit).
4. Verify with the runbook's verification step and a reconciliation check.
5. Postmortem within 48h: timeline, impact in $ and requests, 5 whys, owned actions.
6. Blameless; actions enter the backlog with priority and a due date.

Postmortem template: [appendix-a-templates.md §3](./appendix-a-templates.md#3-postmortem).

---

## 5. Continuous improvement (P7)

### 5.1 Operating cadence

| Cadence | Activity | Output |
|---|---|---|
| Daily | Automated reconciliation report; failed-webhook retry review | Review-queue items cleared |
| Weekly | Provider cost vs. revenue, margin drift, abuse review, dependency audit | Actions + backlog items |
| Monthly | SLO review, cost optimization, backup restore drill, debt/ADR review | SLO review note; debt updated |
| Per incident | Postmortem | Owned actions |
| Per sprint | Retro | ≤ 3 owned actions |

### 5.2 Debt and improvement inputs

- Retro actions
- Postmortem actions
- SLO misses and error-budget burn
- Tech-debt register ([`docs/operations/tech-debt.md`](./operations/tech-debt.md)) — every item carries a trigger ("fix before X"); the RAID log is [`docs/operations/raid.md`](./operations/raid.md)
  so it cannot rot silently
- Provider/model economics changes

### 5.3 Change control after launch

Any change to the money path, auth, or public contract requires: design note (or ADR) → tests that
fail first → human review → canary → reconciliation check. The lifecycle's gates do not expire at
launch; they shrink.

---

[← Prev](./08-release.md) · [Index](./index.md) · [Next →](./10-payments.md)
