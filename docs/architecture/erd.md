# ERD — entity reference

**Phase:** P2 · **Owner:** Tech Lead · **Status:** v1.0
Source of truth: `packages/db/src/schema.ts` and `packages/db/src/auth-schema.ts`. Migrations:
`packages/db/drizzle/0000…0005`.
Companion: [Domain model](./domain-model.md) · [LLD](./lld.md) · [Index](../index.md)

- [← Prev](./lld.md) · [Index](../index.md) · [Next →](./threat-model.md)

---

## 1. Relationships

```
user ─1─┬─< session
        ├─< account            (auth)
        ├─< api_keys
        ├─1─ ledger_accounts
        ├─< ledger_entries
        ├─< holds
        ├─< usage_records
        └─< payment_intents ─< payment_events

providers ─< model_routes >─ models ─< pricing_rules

audit_log        (actor → user, soft reference)
platform_settings, feature_flags   (key/value singletons)
```

All child tables cascade from `user` on delete; nothing is deleted operationally (disable instead).

---

## 2. Auth tables (Better Auth)

| Table | Columns | Notes |
|---|---|---|
| `user` | `id` pk, `name`, `email` unique, `email_verified`, `image`, `created_at`, `updated_at`, `role` (default `user`), `disabled` (default false), `disabled_reason`, `disabled_at` | `role` and `disabled*` are server-side only — never accepted from a client |
| `session` | `id` pk, `expires_at`, `token` unique, `created_at`, `updated_at`, `ip_address`, `user_agent`, `user_id` → user | Index `session_userId_idx` |
| `account` | `id` pk, `account_id`, `provider_id`, `user_id` → user, tokens, `scope`, `password` | Holds the scrypt password hash |
| `verification` | `id` pk, `identifier`, `value`, `expires_at`, timestamps | Index `verification_identifier_idx` |

## 3. Billing tables

| Table | Columns | Notes |
|---|---|---|
| `ledger_accounts` | `user_id` pk → user, `available_micro` numeric(20,0) default 0, `reserved_micro` numeric(20,0) default 0, `updated_at` | Checks: both ≥ 0 |
| `ledger_entries` | `id` bigserial pk, `user_id` → user, `kind`, `amount_micro` numeric(20,0), `ref`, `created_at` | Checks: `kind ∈ {credit,reserve,debit,release}`, `amount > 0`. Unique `(user_id, kind, ref)` = idempotency. Index `(user_id, created_at)` |
| `holds` | `id` pk, `user_id` → user, `amount_micro`, `ref`, `status` (`open`/`settled`), `created_at`, `settled_at` | Unique `(user_id, ref)`; index `(status, created_at)` for the reaper |
| `pricing_rules` | `id` pk, `model_id` → models, `margin_bps` ≥ 0, `cost_prompt_micro_per_1k`, `cost_completion_micro_per_1k`, `effective_from`, `created_by` | Append-only; index `(model_id, effective_from)` |
| `platform_settings` | `key` pk, `value` jsonb, `updated_by`, `updated_at` | Margin, limits, min top-up, IPN window |
| `feature_flags` | `key` pk, `enabled`, `updated_at` | Reserved for staged rollout |

## 4. Identity / keys

| Table | Columns | Notes |
|---|---|---|
| `api_keys` | `id` pk, `user_id` → user, `name`, `prefix` unique, `key_hash` (scrypt), `scopes` text[] default `{chat,models}`, `last_used_at`, `revoked_at`, `created_at` | Index `api_keys_user_idx`; the secret is never stored |

## 5. Catalog

| Table | Columns | Notes |
|---|---|---|
| `providers` | `id` pk, `name`, `adapter`, `base_url`, `credentials_env`, `enabled`, `priority`, timestamps | Index `(enabled, priority)`; secrets only via env |
| `models` | `id` pk (the public alias), `enabled`, `context_window`, timestamps | Alias metadata only |
| `model_routes` | (`alias` → models, `provider_id` → providers) pk, `provider_model`, `priority` default 100, `enabled`, `created_at` | Indexes `model_routes_provider_idx`, `(alias, priority)` |

## 6. Metering, payments, governance

| Table | Columns | Notes |
|---|---|---|
| `usage_records` | `id` pk, `user_id` → user, `request_id` unique, `model`, `provider`, `prompt_tokens`, `completion_tokens`, `cost_micro`, `price_micro`, `created_at` | Unique `request_id` = idempotent metering; index `(user_id, created_at)` |
| `payment_intents` | `id` pk, `user_id` → user, `amount_micro`, `provider` default `nowpayments`, `external_id` unique, `status` default `pending`, timestamps | Unique `external_id` = credit-at-most-once |
| `payment_events` | `id` pk, `payment_intent_id`, `status`, `raw_payload` jsonb, `received_at` | Raw IPN forensics; index on intent |
| `audit_log` | `id` pk, `actor_id`, `action`, `target`, `metadata` jsonb, `created_at` | Index `audit_log_created_idx`; append-only |

## 7. Money representation

| Aspect | Rule |
|---|---|
| Unit | Integer micro-USD; 1 USD = 1,000,000 |
| Storage | `numeric(20,0)`; read/written as `bigint` or a decimal string — **never** a JS float |
| Arithmetic | Integer-only helpers in `@gateway/contracts`; margin applied with one documented rounding step |
| API exposure | `GET /v1/credits/balance` returns micro-USD strings/integers |
| Display | The console converts to USD for display only |

## 8. Migration history

| File | Change |
|---|---|
| `0000_crazy_cassandra_nova.sql` … `0003_funny_scrambler.sql` | Initial 13 tables, constraints, indexes |
| `0004_spicy_madripoor.sql` | Round-6 additions (settings/flags surface) |
| `0005_gigantic_xavin.sql` | `user.disabled`, `user.disabled_reason`, `user.disabled_at` |

Migrations are forward-only; schema changes must be additive and backwards compatible for one
release so a rollback to the previous image still runs.

## 9. Rebuild and verify

```bash
pnpm db:migrate                       # apply to the compose database
pnpm --filter @gateway/db test        # constraint + ledger concurrency suites
psql "$DATABASE_URL" -c '\d+ ledger_entries'
```
