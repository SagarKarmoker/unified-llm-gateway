# 0002. Append-only ledger with holds and compensating entries

Status: Accepted
Date: 2026-12-02
Deciders: Tech Lead
Related: `packages/ledger/src/ledger.ts`, docs/05-design.md §6, docs/10-payments.md

## Context
Requests must reserve funds before a provider call and settle afterwards with the real token usage.
A client can abort mid-stream; a provider can fail; a payment webhook can replay. The system must
never double-charge, overdraw, or "fix" a balance by editing a row.

## Options
1. **Mutable balance column** — fast, but any bug is unrecoverable and unauditable.
2. **Append-only entries only** — auditable, but requires scanning to compute a balance per request.
3. **Append-only entries + holds table + derived balance** — auditable, with a cheap reservation
   primitive and a balance that can always be recomputed.

## Decision
Option 3. Entries are `credit | reserve | debit | release`. `reserve` and `release` only move value
between available and reserved; only `credit` and `debit` change the total. Idempotency keys are
`(userId, ref)` for credits and holds. Settlement can never exceed the reserved amount; anything
else is a failed hold requiring a new request.

## Consequences
- Admin corrections are compensating entries with actor + reason, visible in `audit_log`.
- The invariant `credits − debits = available + reserved` is asserted in tests and by the daily
  reconciler.
- Postgres implementation must lock the account row (or use a serializable transaction) so the
  invariant holds under concurrency; the in-memory implementation is the reference semantics.
- Unsettled holds need a reaper (provider timeout) — tracked for Sprint 1/2.
