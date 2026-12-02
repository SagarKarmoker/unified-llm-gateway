# Runbook — Rate-limit tuning

**Severity:** Sev3 (tuning) / Sev2 if legitimate traffic is blocked.
**Alert:** 429 rate above baseline, or abuse reports.

## Diagnosis
1. Split the signal: `/metrics` counters plus `x-ratelimit-limit/remaining` headers.
   Per-key 429s point at `rateLimitBurst`/`rateLimitPerMinute`; per-IP 429s at the IP knobs.
2. Confirm the caller is legitimate: check `GET /admin/users/:id/ledger` and usage patterns.
3. Remember the per-IP bucket is pre-auth and shared by NAT/offices; one noisy tenant can throttle
   others behind the same IP.

## Mitigation
- Adjust without a restart: `PUT /admin/settings {"rateLimitBurst":120,"rateLimitPerMinute":600,
  "rateLimitIpBurst":300,"rateLimitIpPerMinute":900}` (15 s cache).
- For a single abusive key: revoke it instead of raising global limits.
- If Redis is down, both buckets fail open by design; check `/readyz` `redisReachable` before
  trusting the numbers.

## Verification
- A burst test shows 429 only past the new limit (`x-ratelimit-remaining` reaches 0).
- Normal traffic stops receiving 429.
- `rate_limit_redis_error` is absent from logs.

## Follow-up
Record the final numbers and the reason in the change log. Update defaults only when the pattern is
structural (for example, a new heavy endpoint class).
