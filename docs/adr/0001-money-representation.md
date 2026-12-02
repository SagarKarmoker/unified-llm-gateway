# 0001. Money is integer micro-USD

Status: Accepted
Date: 2026-12-02
Deciders: Tech Lead
Related: `packages/contracts/src/money.ts`, `packages/ledger`, docs/05-design.md §4

## Context
Balances, per-token prices and margins must reconcile exactly. Provider prices arrive as decimal
strings and are tiny per token (sub-cent), so floating point would accumulate drift and break
reconciliation.

## Options
1. **Float/decimal-in-JS number** — simple, but `0.1 + 0.2` drift; unusable for reconciliation.
2. **Integer micro-USD (`bigint` in code, `numeric(20,0)` in Postgres)** — exact arithmetic,
   representable range covers any realistic balance; requires parse/format helpers.
3. **Decimal library (decimal.js)** — exact, but adds a dependency and invites accidental JS numbers.

## Decision
Option 2. `MicroUsd = bigint`, 1 USD = 1_000_000. Parsing is string-based (`usdToMicro`), rendering
is fixed 6 dp (`microToUsd`), margin rounding is half-up at the micro boundary (`applyMargin`).

## Consequences
- Money can never be a `number` in a signature; review rejects floats on the money path.
- Provider adapters must convert their decimal prices once, at the boundary, and the conversion is
  tested.
- `bigint` does not serialise to JSON natively — API responses expose strings (OpenAPI `string`,
  pattern `^\d+$`). Tracked for S2-5.
- Refunds/credits are always positive integers; direction is carried by the ledger entry kind.
