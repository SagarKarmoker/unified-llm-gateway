# Runbook — Payments IPN failure

**Severity:** Sev1 if users are paying without being credited; Sev2 if IPNs are merely delayed.
**Alert:** `ipn processing lag > 5 min`, or `payment_events` review queue depth rising.

## Symptom
- User paid but the balance did not change.
- Provider retries hit `POST /payments/nowpayments/ipn` and return non-2xx.
- `GET /admin/reconciliation` reports `creditedEventsWithoutLedgerEntry` or stale pending intents.

## Diagnosis
1. Check the raw event store, never the provider dashboard first:
   `SELECT id, payment_intent_id, status, received_at FROM payment_events ORDER BY received_at DESC LIMIT 20;`
2. Signature failures are silent by design (401, no event row). Check the api log for
   `payment_signature_invalid` and confirm `NOWPAYMENTS_IPN_SECRET` matches the provider dashboard.
3. Confirm the intent exists and the amount matches:
   `SELECT id, amount_micro, status, external_id FROM payment_intents WHERE id = '<order_id>';`
4. Run `GET /admin/reconciliation?olderThanMinutes=60` and read `creditedEventsWithoutLedgerEntry`.

## Mitigation
- **Signature mismatch:** rotate the secret to the provider's current value, restart the api, ask the
  provider to retry. Never disable verification.
- **Amount mismatch (under/overpayment):** the IPN path already routes it to review and does **not**
  credit. Resolve per policy (`docs/10-payments.md` §5) with an admin adjustment referencing the
  intent id, and record the reason.
- **Event credited but no ledger entry:** re-post the IPN (credit is idempotent on
  `ipn:<eventId>`), then re-run reconciliation. If still missing, credit manually with the event id
  as `ref` and file a Sev2 postmortem.
- **IPN endpoint down:** the provider retries, but if retries are exhausted, replay events from the
  provider API into the endpoint after the fix.

## Verification
- `GET /admin/users/<id>/ledger` shows exactly one `credit` entry per event.
- `GET /admin/reconciliation` returns `matched: true` (review counts may stay non-zero).
- The user's `GET /v1/credits/balance` equals the expected amount.

## Follow-up
Record the event ids, intent ids and the reconciliation snapshot in the incident note. If verification
was ever bypassed, treat it as a security incident.
