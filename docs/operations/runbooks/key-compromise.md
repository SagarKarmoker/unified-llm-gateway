# Runbook — API key or session compromise

**Severity:** Sev1 if money is moving; Sev2 otherwise.
**Alert:** anomalous usage for one key, user report, or a key found in a public repo.

## Diagnosis
1. Identify the key: `GET /admin/users/:id/ledger` and `GET /console/usage` show prefix, volume and
   models; the raw secret is never recoverable (only a hash is stored).
2. Check recent requests by that key in `audit_log` metadata (`apiKeyId`) and `usage_records`.
3. Confirm whether the user's session cookie is also exposed (password reset required).

## Mitigation
1. Revoke the key immediately: `DELETE /console/keys/:id` (clears the verification cache).
2. If the account is compromised, force a password reset via Better Auth and revoke all keys
   (`GET /console/keys` lists ids; revoke each).
3. If funds were abused, issue a compensating debit with a reason:
   `POST /admin/users/:id/adjustments {"amountMicro":"-…","reason":"abuse …","ref":"…"}`.
   Never edit balances directly.
4. Rotate any provider credential that could be reached from the same host.

## Verification
- The revoked key returns 401 (cache is cleared).
- No further usage rows from that key.
- Ledger invariant holds for the user, and the audit log has the revocation + adjustment.

## Follow-up
Postmortem within 48 h. If the key leaked from a repo, add secret scanning and rotate
`BETTER_AUTH_SECRET` only if sessions are implicated (it invalidates everyone).
