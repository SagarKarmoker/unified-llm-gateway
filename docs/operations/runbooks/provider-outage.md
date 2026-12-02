# Runbook — Provider outage

**Severity:** Sev2 (degraded), Sev1 if every provider for a top model is down.
**Alert:** circuit opens for a provider, `provider_unavailable` 5xx spike, `/metrics`
`gateway_requests_total{outcome="error"}` rising.

## Symptom
- Users report 502/503 for one model or provider.
- `GET /admin/reconciliation` is clean (this is not a money bug).
- Circuit breaker for the provider is `open` (it skips the provider entirely).

## Diagnosis
1. Identify scope: is it one provider, one alias, or all traffic?
   `GET /v1/models` (own key) and compare `gateway_requests_total` by provider in `/metrics`.
2. Check the provider's status page and our egress: `curl -sS -o /dev/null -w '%{http_code}' <baseUrl>/models`
   from the host (never print credentials).
3. Confirm the breaker state via logs (`circuit` transitions) and the last provider error in the api log
   (`provider_unavailable` entries include provider + reason, never prompt content).
4. If only one alias is affected, check catalog rows: `GET /admin/models` for enabled routes and
   disabled providers (`GET /admin/providers`).

## Mitigation
- **Route around it:** add or re-enable another provider for the alias
  (`POST /admin/models/:id/routes`), then `POST /admin/registry/reload`. Lower `priority` wins.
- **Disable the bad provider:** `PATCH /admin/providers/:id {"enabled":false}` + reload.
- **If the breaker is stuck open**, wait for `PROVIDER_COOLDOWN_MS` (default 30 s) or reload the
  registry; do not restart the api for this.
- If no provider remains, the honest answer is 503 for that alias — do not silently downgrade a
  different model without telling the user.

## Verification
- `/metrics` shows the provider no longer receiving traffic and errors falling.
- `/readyz` is `ready`; a test chat against the affected alias succeeds.
- Ledger invariant holds for the test user (`GET /admin/users/:id/ledger`).

## Follow-up
If a single provider is repeatedly opened, either remove it from the catalog or move it to the lowest
route priority. Record the outage window in the incident log.
