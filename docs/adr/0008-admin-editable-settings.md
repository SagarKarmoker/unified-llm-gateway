# 0008. Pricing and rate limits are admin-editable data, not env vars

Status: Accepted
Date: 2026-12-02
Deciders: Platform Owner, Tech Lead
Related: `platform_settings`, `pricing_rules`, `apps/api/src/admin/settings.service.ts`,
`apps/api/src/admin/pricing.service.ts`, docs/09-operations.md

## Context
The owner wants margin and rate limits changed from the admin dashboard, without a deploy. Env vars
would require a restart and leave no audit trail; hard-coded constants would require a release.

## Options
1. **Env vars** — simple, but a restart per change and no history.
2. **`platform_settings` JSON row + short-lived in-process cache** — atomic writes, audited, no
   restart, at most `CACHE_TTL_MS` of staleness.
3. **Config service / feature-flag SaaS** — another dependency and another secret to manage.

## Decision
Option 2.

- `platform_settings(key='platform', value jsonb, updated_by, updated_at)` holds
  `{ marginBps, rateLimitBurst, rateLimitPerMinute, minTopupMicro }`.
- `SettingsService` validates and clamps every field, caches for 15 s, and writes an
  `admin.settings` audit row on update.
- `PricingService` reads the newest `pricing_rules` row per model (append-only history) and falls back
  to the platform margin plus the adapter's cost estimate when a model has no rule.
- `RateLimitGuard` reads the settings per request (through the cache) so a limit change applies to the
  next request; the Redis token bucket takes the policy as an argument.
- `PaymentService` enforces `minTopupMicro` from the same source.

## Consequences
- A settings change is eventually consistent within 15 s per process; with one API process on the VM
  that is effectively immediate.
- Invalid values are rejected at the admin boundary, not silently coerced.
- Per-model pricing history is never mutated; a correction is a new rule.
- Tests must not leave `platform_settings` dirty — the settings suite restores defaults in `afterAll`.
- Rate-limit buckets are intentionally disposable (`allkeys-lru`), so a Redis restart resets limits.
