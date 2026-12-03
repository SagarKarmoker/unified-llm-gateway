# Domain Model

**Phase:** P2 · **Owner:** Tech Lead · **Status:** v1.0
Companion: [HLD](./hld.md) · [LLD](./lld.md) · [ERD](./erd.md) · [Index](../index.md)

- [← Prev](./hld.md) · [Index](../index.md) · [Next →](./lld.md)

---

## 1. Bounded contexts

| Context | Owns | Depends on |
|---|---|---|
| **Identity** | Users, sessions, API keys, roles, disabled state | — |
| **Catalog** | Providers, aliases, routes, price rules, settings | — |
| **Billing** | Ledger accounts, entries, holds, pricing application | Identity, Catalog |
| **Metering** | Usage records, token counts, daily rollups | Billing, Catalog |
| **Payments** | Intents, provider events, credit-once guarantees | Billing, Identity |
| **Governance** | Audit log, adjustments, reconciliation views | All |

Dependencies point one way: Billing never calls back into Payments, and Catalog knows nothing about
money movement.

---

## 2. Aggregates and invariants

### 2.1 LedgerAccount (aggregate root)

State: `availableMicro`, `reservedMicro`. The balance a customer sees is `available − 0` with
`reserved` shown separately as "in flight".

Invariants — enforced in code **and** the database:

| Invariant | Enforcement |
|---|---|
| `available >= 0`, `reserved >= 0` | Check constraints on `ledger_accounts` |
| `sum(entries) = available + reserved` | Reconciler asserts; concurrency test asserts |
| Every movement has an entry of the matching kind | `ledger_entries.kind ∈ {credit, reserve, debit, release}` |
| One entry per `(user, kind, ref)` | Unique index — makes retries idempotent |
| No balance is ever written directly | Only `PostgresLedger` transacts; no `UPDATE ... SET available` outside it |

Operations: `reserve(userId, amount, ref)` → hold; `settle(holdRef, actual)` → debit + release
remainder; `release(holdRef)`; `credit(userId, amount, ref)`; `charge(userId, amount, ref)` for
overage after settle; `adjust(userId, ±amount, reason)` (admin, audited).

### 2.2 Hold (entity inside the ledger aggregate)

A hold is a reservation with a `ref` (the request id). It is either `open` or `settled`. Orphaned
holds from crashed requests are reaped by the worker. A hold is never partially settled twice — the
unique `(user, ref)` index plus the ledger entry ref make replay a no-op.

### 2.3 ModelAlias (aggregate root: `models` + `model_routes` + `pricing_rules`)

An alias is *callable* only when it has ≥1 enabled route and ≥1 price rule. Routing order is
`model_routes.priority` ascending; the circuit breaker removes unhealthy candidates for a cooldown.
Price rules are **append-only** with `effective_from`: the rule in force at request time is applied
and its id is recorded with the usage row, so history is explainable forever.

### 2.4 Provider

Credentials live in the environment, referenced by `credentials_env`; the row holds the adapter,
base URL, enabled flag and priority. Provider health (breaker state) is runtime, not persisted.

### 2.5 PaymentIntent

Lifecycle: `pending → confirming → finished` (or `failed` / `expired`). Exactly one ledger credit
per provider payment id, guaranteed by the unique `payment_intents.external_id` index plus the
credit entry's `ref`. `payment_events` stores the raw IPN payload for forensics; duplicate or
replayed callbacks are recorded but never credited twice.

### 2.6 UsageRecord

One row per billed request, unique on `request_id`. Holds tokens, the charged amount, the
price-applied amount and the provider that actually served it. Used for analytics, CSV export and
reconciliation; never used as the source of truth for balance.

### 2.7 AuditEntry

Append-only record of an admin mutation: actor, action, target, before/after metadata. If an admin
action exists without an audit row, that is a defect, not a gap.

---

## 3. Domain events (in-process)

| Event | Emitted when | Consumers |
|---|---|---|
| `request.reserved` | Hold placed | Logs, metrics |
| `request.settled` | Usage metered and charged | Usage record, metrics |
| `request.overage_uncovered` | Cost exceeded what could be collected | Review flag, metrics, logs |
| `payment.credited` | IPN verified and credited | Ledger, invoice status |
| `payment.review` | Amount/intent mismatch | Operator review surface |
| `provider.unhealthy` / `provider.healthy` | Breaker transitions | Health endpoint, logs |
| `key.revoked` | Console/admin revoke | Verify-cache eviction |
| `user.disabled` | Admin action | Session guard, verify-cache eviction |

Events are synchronous today (one process); they become durable when a second service lands
([TD-15](../operations/tech-debt.md)).

---

## 4. Terms used in code and docs

| Term | Meaning |
|---|---|
| **alias** | The public model id a customer sends (`mock/echo`, `openai/gpt-4o-mini`) |
| **route** | A binding from an alias to a provider + that provider's model id |
| **hold** | A reservation of balance before a provider call |
| **settle** | Convert a hold into a debit for the actual cost and release the remainder |
| **overage** | Cost above the hold, charged after settle |
| **micro-USD** | 1 USD = 1,000,000; the only money unit in the system |
| **list price** | Price after platform margin, per 1M tokens, shown to customers |
| **provider cost** | What the provider charges us, before margin |
