# Runbook — Streaming stall / first-token latency

**Severity:** Sev2.
**Alert:** first-token p95 > 2.5 s for 10 min, or stream connections growing while request rate is flat.

## Symptom
- Clients hang on `stream=true`; some report a 200 with no chunks.
- Gateway latency metrics for `/v1/chat/completions` climb while provider latency is normal.

## Diagnosis
1. Reproduce with a bounded client:
   `curl -sSN --max-time 20 -H "authorization: Bearer …" -H 'content-type: application/json' -d '{"model":"…","messages":[{"role":"user","content":"ping"}],"stream":true}' $BASE/v1/chat/completions | head -5`
2. Check whether chunks arrive at all. No chunk + no error means the provider call is hanging: the
   request timeout (`GATEWAY_REQUEST_TIMEOUT_MS`, default 30 s) will eventually abort it.
3. Check `gateway_requests_total{outcome="aborted"}` — aborts settle delivered tokens only, so money
   is not lost, but a high rate means clients are giving up.
4. Inspect the provider's health response time (`GET /admin/providers/health`).

## Mitigation
- Remove the slow provider from the alias (route priority or `enabled:false`) + reload.
- Lower `GATEWAY_REQUEST_TIMEOUT_MS` only if the provider's normal first token is well under it.
- Never retry after the first chunk: that would duplicate text and double-charge. Let the client
  retry the whole request instead.

## Verification
- A streaming smoke request yields chunks and `data: [DONE]`.
- The user's balance shows exactly one charge for the request (`GET /admin/users/:id/ledger`).
- `reservedMicro` returns to 0 (no stuck hold); otherwise reap stale holds.

## Follow-up
If stalls correlate with a provider, keep it off the alias until it is stable. If they correlate with
our process, capture goroutine-equivalent evidence (heap/active handles) before restarting.
