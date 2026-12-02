# Runbook — Ledger mismatch

**Severity:** Sev1. Money is wrong or unaccounted for.
**Alert:** `ledger reconciliation mismatches > 0`, or the ledger invariant test failing on `main`.

## Symptom
- `audit_log` / reconciliation reports an orphan top-up credit or a credited event without an entry.
- A user balance does not match `credits − debits` for their account.

## Diagnosis
1. Snapshot the evidence before changing anything:
   ```sql
   SELECT id, user_id, kind, amount_micro, ref, created_at
     FROM ledger_entries WHERE user_id = '<id>' ORDER BY id;
   SELECT * FROM holds WHERE user_id = '<id>' ORDER BY created_at DESC;
   SELECT * FROM payment_intents WHERE user_id = '<id>';
   SELECT * FROM payment_events WHERE payment_intent_id IN
     (SELECT id FROM payment_intents WHERE user_id = '<id>');
   ```
2. Compute the invariant: `credit + release − debit` must equal `available + reserved`
   (`reserve` is an internal transfer and cancels out).
3. Compare `usage_records.price_micro` sums against `debit` entries for the period.
4. Run `GET /admin/reconciliation` for the platform-wide view.

## Mitigation
- **Never** `UPDATE ledger_accounts` to "fix" a balance. Use `POST /admin/users/:id/adjustments`
  with a reason and a stable `ref` so the correction is auditable and replay-safe.
- If a hold is stuck open with no request, let `POST /admin/holds/reap` release it, or run
  `pnpm holds:reap 15`.
- If a debit is missing after a successful completion, reconcile against
  `usage_records.request_id` and add a compensating entry referencing it.

## Verification
- The invariant holds for the affected user(s).
- `GET /admin/users/:id/ledger` shows the compensating entry with the actor id.
- Reconciliation returns `matched: true`.

## Follow-up
Postmortem within 48h. Add a regression test that reproduces the exact sequence (all money-path fixes
must fail first).
