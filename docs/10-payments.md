# 10 — Payments (NowPayments)

**Applies to:** P2 design, P4 verify, P6 operate · **Owner:** Owner + Tech Lead

- [← Prev](./09-operations.md) · [Index](./index.md) · [Next →](./11-governance.md)

Crypto payments are irreversible, so this lane has its own gates. **Payment is NowPayments only in
v1**; the code must still hide the provider behind `PaymentProviderPort` so a second rail is
additive, not a rewrite.

---

## 1. Terms to pin down in design

- Invoice creation: amount, currency (USDT/USDC/BTC…), expiry, idempotency key
- Status model and which statuses are terminal
- Amount precision and rounding for each asset
- Underpayment / overpayment policy
- Fee bearing (platform vs. user) and how fees are recorded
- Refund policy (crypto refunds only via NowPayments; never a silent ledger credit)

---

## 2. Status model

```
waiting ─▶ confirming ─▶ confirmed ─▶ sending ─▶ finished
   │            │            │           │
   └────────────┴────────────┴───────────┴──▶ failed / expired / refunded
```

Rules:

- Only a verified terminal success status credits the balance.
- Out-of-order IPNs are tolerated: state transitions are monotonic, and replayed terminal events are
  no-ops.
- An IPN arriving before the user returns from the hosted page still credits correctly.

---

## 2.1 Credentials and the live-payment interlock

- Sandbox and production keys are **different**. The sandbox base rejects a production key with
  `403 INVALID_API_KEY`, and the production base rejects a sandbox key the same way.
- `pnpm pay:check` performs a read-only probe and reports which base the configured key belongs to.
  It creates nothing and prints no secret material.
- `ALLOW_LIVE_PAYMENTS=true` is required before any invoice is created against a live base. Without
  it, `POST /payments/intents` returns `403 forbidden` and no intent row is written. The flag stays
  `false` on laptops and staging.
- Real IPNs need a public HTTPS callback (`NOWPAYMENTS_IPN_URL`). Without it, invoices are still
  created, but the provider has nowhere to deliver the event. Production uses a named Cloudflare
  tunnel (ADR-0009); development uses `./scripts/tunnel.sh --update-env` (ephemeral URL).
- Production base is `https://api.nowpayments.io/v1`. The safety interlock is for accidental use:
  `ALLOW_LIVE_PAYMENTS=true` on the VM, `false` everywhere else.
- `GET /readyz` reports `paymentsEnvironment` (`mock` | `sandbox` | `live`) and
  `livePaymentsAllowed`, so a misconfigured deployment is visible before the first top-up.

## 3. Gates

| Stage | Requirement |
|---|---|
| Design | Document statuses, precision, expiry, under/overpayment policy |
| Sandbox | Full integration validated on NowPayments sandbox with real IPN POSTs through a tunnel |
| Security | IPN signature (HMAC-SHA512 over sorted JSON) verified with constant-time compare; raw body preserved; replay window enforced |
| Idempotency | Unique constraint on IPN payment id and event id; credit is a single ledger transaction |
| Observability | Every invoice/event/credit stored raw and queryable; funnel dashboard live |
| Ops | Daily reconciliation job, manual-review queue, refund runbook |
| Compliance | All countries accepted, **no tax handling**, **no KYC**, **no refunds**; ToS and "all sales final" page live before launch |

---

## 4. Failure tests

Release-blocking, automated where possible:

| # | Case | Expected |
|---|---|---|
| 1 | Forged signature | `401`, event stored as rejected, no credit |
| 2 | Wrong amount (underpayment) | Correct partial credit per policy + review flag |
| 3 | Overpayment | Credit full amount + review flag or auto-refund per policy |
| 4 | Unknown invoice id | No credit, alert |
| 5 | Duplicate IPN (5×) | Exactly one credit |
| 6 | Out-of-order status | Final state correct, no double credit |
| 7 | IPN for expired invoice | Rejected with reason, review queue |
| 8 | Webhook outage / retries exhausted | Reconciler credits from provider API poll |
| 9 | Provider API unreachable during invoice creation | User sees a retryable error, no orphan intent |
| 10 | Manual ledger adjustment after dispute | Compensating entry + audit row |

---

## 5. Refunds and disputes

**Policy: no refunds.** Crypto top-ups are final; this is published in the ToS and shown on the
top-up screen (`D3` in [03-inception.md](./03-inception.md#3-decision-log)).

- Support may issue a **goodwill credit** through the admin adjustment endpoint when the platform is
  at fault (for example a double charge). That is a compensating ledger entry with a reason and an
  audit row — not a refund of the original payment.
- Never "fix" a balance by editing a row, and never send crypto back manually.
- Chargebacks do not exist for crypto transfers; disputes are handled as support tickets with the
  intent id and event ids from `payment_events`.
- Underpayment is **not** partially credited: it goes to review, and the user is asked to top up again
  (`payment.amount_mismatch`).

---

## 6. Launch gate

- 7 consecutive days of sandbox operation with zero unreconciled events
- 3 pilot real payments reconciling exactly, including one underpayment case
- Reconciliation job and review queue exercised by a human at least twice
- "No refunds" and "no KYC / all countries" policy pages published

---

[← Prev](./09-operations.md) · [Index](./index.md) · [Next →](./11-governance.md)


## Settlement and overage

A request reserves a hold sized from a token estimate, then settles to the provider's reported
usage. When actual usage exceeds the hold, the gateway settles the hold and charges the difference
through `LedgerPort.charge()` (`ref=<requestId>:overage`, idempotent). The balance can never go
negative: if the overage is not fully collectable, the affordable part is debited and the usage row
is flagged `review: overage_uncovered` in the audit trail plus the
`gateway_overage_uncovered_micro_total` metric. A shortfall is an operations signal, not a reason to
fail a delivered response.
