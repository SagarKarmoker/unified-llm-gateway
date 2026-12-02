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
- Tech-debt register (`docs/operations/tech-debt.md`) — each item carries a trigger ("fix before X")
  so it cannot rot silently
- Provider/model economics changes

### 5.3 Change control after launch

Any change to the money path, auth, or public contract requires: design note (or ADR) → tests that
fail first → human review → canary → reconciliation check. The lifecycle's gates do not expire at
launch; they shrink.

---

[← Prev](./08-release.md) · [Index](./index.md) · [Next →](./10-payments.md)
