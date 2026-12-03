# 15 — Admin Guide

**Phase:** P6 Operate · **Audience:** Platform Owner / administrators · **Owner:** Platform Owner
**Status:** v1.0 · **Applies to:** gateway v1.0

- [← Prev](./14-user-guide.md) · [Index](./index.md) · [Next →](./appendix-a-templates.md)

This is the operator manual: how to price the catalog, manage providers and users, keep the money
path healthy, and what to do when something breaks. End users should read
[14 — User Guide](./14-user-guide.md).

---

## 1. Getting admin access

Roles live on the user row. To promote an existing account:

```bash
pnpm admin:grant someone@example.com        # sets role = 'admin'
```

Then sign in and the sidebar grows an **Admin** group. The admin API requires a **session cookie plus
the `admin` role** — API keys are never accepted on `/admin/*`.

Guard rails built into the user endpoints:

- An admin **cannot disable or demote themselves** (prevents locking the platform out).
- The **last enabled admin cannot be disabled or demoted**.
- Every mutation writes an `audit_log` row with the actor, target, before/after values and request
  id.

Confirm access with `GET /admin/overview` or by opening `#/admin/users`.

---

## 2. Admin console tour

| Page | Route | Purpose |
|---|---|---|
| Users | `#/admin/users` | Directory, account detail, role/status, sessions, adjustments, ledger |
| Settings | `#/admin/settings` | Global margin and rate limits |
| Providers | `#/admin/providers` | Provider credentials, health, enable/disable |
| Catalog | `#/admin/models` | Aliases, routes/priority, pricing rules |
| Reconciliation | `#/admin/reconciliation` | Provider vs ledger comparison, holds, drift |

The public catalog (`#/models`) is what customers see; the admin Catalog page is the write side of
the same data.

---

## 3. Catalog and routing

### 3.1 The three tables

```
providers      credentials + base URL + enabled flag
models         the public alias a customer types (e.g. "openai/gpt-4o-mini")
model_routes   ordered (model → provider, upstream model id, priority)
pricing_rules  append-only price per alias
```

An alias is callable only when it has **at least one enabled route** and **at least one pricing
rule**. A route without a price yields `503 pricing_not_configured`; a model without a route yields a
`model_not_allowed`/unavailable result. Both are visible on the Catalog page as warnings.

### 3.2 Failover

Routes are attempted in `priority` order (lower first). A failure **before the first token** moves to
the next route; after that the response is never retried, so customers cannot receive duplicated
text. A provider that keeps failing trips its circuit breaker and is skipped until it recovers. Use
the Providers page to see health at a glance — the console polls it every 30 seconds.

Recommended shape for every important alias: **two live routes at different priorities**, ideally
different vendors.

### 3.3 Pricing

Pricing is **append-only**: adding a rule supersedes the previous one, and history is preserved so a
customer's past invoice can always be re-explained. Charges are
`provider cost × (1 + marginBps/10000)`, computed per request at request time.

Checklist when onboarding an alias:

1. Provider row exists and is enabled with valid credentials.
2. Model row created with the public alias.
3. At least one route with the correct upstream model id.
4. Pricing rule for **both** prompt and completion (and embeddings input) tokens.
5. Reload the registry (`POST /admin/registry/reload`, or the button on the Catalog page) and call
   the alias once from the playground.

Prices are per 1M tokens, in integer micro-USD. There are no floats on the money path — never enter a
decimal price.

---

## 4. Global settings

Settings are admin-editable and env-overridable. Invalid environment values are **ignored with a
warning, never clamped silently**, so throttling and pricing behaviour cannot change behind your
back.

| Setting | Default | Meaning |
|---|---|---|
| `marginBps` | 1000 | Platform margin in basis points (1000 = 10%) |
| `rateLimitBurst` | 20 | Per-key burst bucket |
| `rateLimitPerMinute` | 120 | Per-key sustained limit |
| `rateLimitIpBurst` | 120 | Per-IP burst (pre-auth) |
| `rateLimitIpPerMinute` | 600 | Per-IP sustained limit |
| `rateLimitAdminBurst` | 30 | Admin-session burst |
| `rateLimitAdminPerMinute` | 120 | Admin-session sustained |
| `rateLimitIpnBurst` | 30 | IPN callbacks per IP, burst |
| `rateLimitIpnPerMinute` | 60 | IPN callbacks per IP, sustained |
| `ipnMaxAgeSeconds` | 3600 | Reject signed IPN events older than this (0 disables) |
| `minTopupMicro` | 1000000 | Minimum top-up ($1.00) |

Changing `marginBps` affects **new** requests only; already-settled usage is untouched.

---

## 5. Payments

Top-ups are **NowPayments only**, crypto. The flow:

1. Customer creates an invoice in the console → `POST /payments/intents`.
2. NowPayments hosts the checkout; the customer pays on-chain.
3. NowPayments calls `POST /payments/nowpayments/ipn` — HMAC-SHA512 over the raw body, with a replay
   window.
4. The gateway credits **exactly once** per provider payment id, regardless of duplicate or replayed
   callbacks, and records a ledger entry plus the invoice status.

Operator rules:

- Live invoices need `ALLOW_LIVE_PAYMENTS=true`. `GET /readyz` reports the payment environment —
  check it before trusting a "paid" claim.
- `PAYMENTS_PROVIDER=mock` exercises the whole path offline; `./scripts/smoke-payments.sh` runs it.
- The IPN endpoint sits behind its own per-IP bucket that **fails open** if Redis is unavailable
  (a Redis outage must not stop revenue).
- Never credit a balance by hand outside the ledger. Use the audited adjustment endpoint.

**Policy reminder:** all top-ups are final — **no refunds, no tax handling, no KYC**, all countries
accepted. If a customer disputes a charge, the answer is the invoice + ledger evidence, not a refund.

Reconciliation (`#/admin/reconciliation`) compares provider-reported amounts against ledger credits
and lists unmatched rows; synthetic/test payments are excluded. Investigate every mismatch; a
mismatch means either a lost webhook or a double credit.

---

## 6. Users

`#/admin/users` lists accounts with balance, activity, role and status. Search by email or name and
filter by status.

### 6.1 Account actions

| Action | Effect |
|---|---|
| Promote / demote | Sets `role`; audited. Blocked for self and for the last enabled admin |
| Disable | Sets `disabled` + reason + timestamp. Sessions are rejected and cached API-key verifications are evicted immediately. Nothing is deleted |
| Enable | Restores access; keys and sessions work again |
| Revoke sessions | Invalidates all console sessions for the user |
| Credit adjustment | Audited ledger entry (positive or negative) with a reason |
| Ledger | Full entry history: holds, settles, adjustments, credits |

**Disable** is the correct first response to abuse: it is instant, reversible, and preserves evidence.
Do not delete rows.

### 6.2 Balance adjustments

Adjustments go through the ledger with a required reason. They are the only sanctioned way to change
a balance, and they appear in the user's ledger and in `audit_log`. Negative adjustments cannot push
a balance below zero.

### 6.3 Overage review

The charge model is *hold, then settle*. If a request costs more than its hold, the excess is charged
after settlement; anything uncollectable is flagged `overage_uncovered` rather than silently capped.
Watch for these flags in usage/ledger views — a cluster means the estimator or the token budgets need
attention, not that a customer should be short-changed.

---

## 7. Running the platform

### 7.1 Health and metrics

| Endpoint | Use |
|---|---|
| `GET /healthz` | Liveness |
| `GET /readyz` | Readiness + payment environment, DB/Redis state |
| `GET /metrics` | RED metrics, stage spans, gateway counters, latency histogram |

`/metrics` must be network-restricted in production (see [08 — Release](./08-release.md) §2.1).

### 7.2 SLOs and the latency budget

The gateway's own overhead budget is **p97.5 ≤ 80 ms** on the billed chat path, measured with:

```bash
pnpm bench                  # fails when p97.5 exceeds the budget
pnpm bench --max-p97 80 --concurrency 4
```

Run it on a **quiet host** — laptop variance is ±40% and will produce meaningless numbers. Results
are part of the go-live checklist.

Other dashboards to watch: error rate by code, `429` ratio, provider failover count, hold-reap
activity, reconciliation drift, and error-budget burn.

### 7.3 Scheduled jobs

| Job | Cadence | Purpose |
|---|---|---|
| Hold reaper | every few minutes | Releases holds orphaned by crashed requests (`POST /admin/holds/reap` for manual runs) |
| Provider health | continuous + 30 s console poll | Circuit breaker state, route skipping |
| Backup | nightly | `pnpm backup`; verify with `pnpm restore` into a scratch database |
| Smoke | after every deploy | `./scripts/smoke.sh` (14 steps) and `./scripts/smoke-payments.sh` (7 steps) |

### 7.4 Deploy and rollback

Use [08 — Release](./08-release.md): image build → migrate → canary → full. Rollback is a previous
image tag; **migrations are forward-only**, so schema changes must be additive and backwards
compatible for one release.

---

## 8. Incident playbook

| Symptom | First check | Likely action |
|---|---|---|
| Spend stopped, `402` spike | Balance vs holds; hold reaper | Reap stranded holds; check settle path |
| `502` spike on one alias | Providers page health | Disable the bad route; failover should already be skipping it |
| Payments not crediting | `/readyz` env; IPN logs; NowPayments dashboard | Check signature failures and replay-window rejections; never credit manually |
| Double credit suspected | Reconciliation page | Compare provider payment id vs ledger; escalate, prepare an audited compensating entry |
| `429` spike | Settings page buckets | Raise limits if abuse-free; otherwise investigate the key |
| Elevated latency | `pnpm bench` on a quiet host | Check DB/Redis saturation and provider latency |
| Admin locked out | `psql` on the user table | Restore `role='admin'` for an enabled account (documented break-glass) |

Always capture the `request_id` before changing anything, and record the incident per
[09 — Operations](./09-operations.md).

---

## 9. Hard rules

1. **Money moves only through the ledger.** No raw `UPDATE` on balances, ever.
2. **Every admin mutation writes an audit row** — if a new admin action does not, it is a bug.
3. **Nothing is deleted.** Disable, revoke, supersede — preserve evidence.
4. **Pricing is append-only.** Never edit a historical price rule.
5. **Customers are not rate-limit collateral.** Limits are per key; a noisy tenant must not degrade
   another tenant's traffic.
6. **A failure before the first token may failover; after it, never retry.**
7. **Verify on a quiet host before publishing latency numbers.**

---

## 10. Where to go next

- [14 — User Guide](./14-user-guide.md) — what customers see
- [10 — Payments](./10-payments.md) — NowPayments gates and failure tests
- [09 — Operations](./09-operations.md) — SLOs, runbooks, postmortems
- [08 — Release](./08-release.md) — deploy, go-live checklist, rollback
- [13 — Roadmap](./13-roadmap.md) — what is next
- `docs/operations/` — runbooks, tech debt, RAID

[← Prev](./14-user-guide.md) · [Index](./index.md) · [Next →](./appendix-a-templates.md)
