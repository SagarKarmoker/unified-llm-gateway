# Runbook — Hold leak

**Severity:** Sev2. Funds are reserved but no request is running.
**Alert:** `staleOpenHolds > 0` in the reconciliation report, or `reservedMicro` growing while
request rate is flat.

## Symptom
- Users report a balance lower than expected while no request is in flight.
- `holds` rows stay `open` past the request timeout.
- Reconciliation reports `staleOpenHolds`.

## Diagnosis
1. `SELECT id, user_id, amount_micro, ref, created_at FROM holds
    WHERE status = 'open' ORDER BY created_at LIMIT 50;`
2. Match each hold `ref` to `usage_records.request_id`. A hold with no usage row and an old
   `created_at` is abandoned.
3. Compare with the api logs for `provider_unavailable` or client aborts around that time.

## Mitigation
- `pnpm holds:reap 15` (or `POST /admin/holds/reap`) settles stale holds at 0, returning the reserved
  amount and writing a `hold.reaped` audit row.
- Do **not** settle a hold at a guessed amount; either the settled charge from usage or 0.
- If the process crashed between hold and provider call, the reaper is the correct fix; if it crashed
  after the provider call but before settle, reconcile against provider usage before reaping.

## Verification
- `reservedMicro` returns to 0 for the affected users.
- Reconciliation reports no stale holds.
- The invariant still holds for each user.

## Follow-up
If leaks recur, look for paths that acquire a hold without a `try/finally` settle. Add a regression
test for that path and a reaper schedule (see TD-21).
