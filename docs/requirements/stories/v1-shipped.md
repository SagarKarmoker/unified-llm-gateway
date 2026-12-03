# v1 shipped stories (consolidated)

**Phase:** P1 · **Owner:** Tech Lead · **Status:** shipped, v1.0
Companion: [Stories README](./README.md) · [Epics](../epics.md) · [Traceability](../traceability.md)

- [← Prev](./README.md) · [Index](../../index.md)

Each story states the outcome and the acceptance criteria that were verified. Test mapping is in
[traceability.md](../traceability.md); verification commands are in
[`shared_memory.md`](../../../shared_memory.md) §8.

---

## E1 — Identity & tenancy

### E1-01 — Sign up and sign in
As a new user I want to create an account and sign in so that I can get a key.
- Given a valid email and a ≥12-character password, when I sign up, then I land in the workspace signed in.
- Given a wrong password, when I sign in, then I get a generic failure that does not reveal whether the email exists.
- Given a password field, when I toggle the eye button, then the input switches between `password` and `text` and the control reports `aria-pressed`.

### E1-02 — API keys
As a user I want scoped API keys so that I can call the gateway from my services.
- Given I create a key, when it is shown, then the secret appears exactly once and only a prefix is stored thereafter.
- Given I request a chat with a key lacking the `chat` scope, then I get `403 model_not_allowed`.
- Given I revoke a key, then the next request with it gets `401 invalid_api_key` without a restart.

### E1-03 — Profile & security
As a user I want to manage my profile and sessions so that I can stay in control of my account.
- Given I change my display name, then `/console/me` and the sidebar both reflect it.
- Given I change my password, when I opt to revoke other sessions, then only the current session survives.
- Given the session list, when I revoke one session, then that device is signed out and the others are not.

---

## E2 — Credit ledger

### E2-01 — Reserve, settle, release
As the platform I want atomic money movement so that a balance can never go negative.
- Given a balance of 10,000 micro, when two requests each hold 6,000 concurrently, then exactly one succeeds and the balance never goes negative.
- Given a hold of 5,000 and an actual cost of 3,200, when the request settles, then 3,200 is debited and 1,800 is released.
- Given the same settlement is retried, then no second debit is written (unique `(user, kind, ref)`).

### E2-02 — Overage
As the platform I want overage collected after settlement so that cost is never silently capped.
- Given a request costs more than its hold, when it settles, then the remainder is charged after settle.
- Given the remainder cannot be collected, then the request is flagged `overage_uncovered` for review, and the balance is not driven negative.

### E2-03 — Audited adjustments
As an admin I want to adjust a balance only through the ledger so that every movement is explainable.
- Given an adjustment with a reason, then a ledger entry and an `audit_log` row are written.
- Given a negative adjustment larger than the balance, then it is refused.

---

## E3 — Payments

### E3-01 — Top-up intent
As a user I want to create a crypto invoice so that I can fund my account.
- Given an amount below `minTopupMicro`, then the request is refused with `invalid_request`.
- Given a valid amount, then an intent is created `pending` and a hosted invoice URL is returned.

### E3-02 — Signed IPN, credit once
As the platform I want verified webhooks so that value cannot be forged.
- Given an invalid HMAC, then `401 payment_signature_invalid` and no credit.
- Given a signed event older than `ipnMaxAgeSeconds`, then `400` and no credit.
- Given the same valid event twice, then exactly one credit is written.
- Given an amount mismatch, then the intent is flagged for review and no credit is written.

---

## E4 — Gateway core

### E4-01 — Non-streaming chat
As an API user I want `POST /v1/chat/completions` to return a normalized completion.
- Given a valid key and sufficient balance, then the response carries `usage.prompt_tokens` and `usage.completion_tokens`.
- Given insufficient balance, then `402 insufficient_credits` and the provider is never called.
- Given malformed input, then `400 invalid_request` and no hold is left open.

### E4-02 — Streaming
As an API user I want SSE streaming so that I can render tokens as they arrive.
- Given `stream: true`, then chunks arrive as `text/event-stream` and a final frame carries usage and charge.
- Given I close the connection early, then the produced tokens are settled and the remainder released.

### E4-03 — Embeddings
As an API user I want `POST /v1/embeddings` billed per prompt token.
- Given a string or array input, then vectors are returned and the run is billed per prompt token.

### E4-04 — Discovery and balance
As an API user I want `GET /v1/models` and `GET /v1/credits/balance`.
- Given a key with the `models` scope, then only enabled aliases are listed.
- Given a key with the `credits` scope, then the balance is returned in integer micro-USD.

---

## E5 — Routing & resilience

### E5-01 — Priority failover
- Given two routes at priorities 10 and 20, when route 10 fails before the first token, then route 20 serves the response and both attempts appear in the audit record.
- Given bytes have already been written, then no retry occurs.

### E5-02 — Circuit breaking and health
- Given a route keeps failing, then it trips the breaker and is skipped until the cooldown expires.
- Given the provider-health endpoint, then the console shows the state within one poll interval.

---

## E6 — Metering & pricing

### E6-01 — Charge correctness
- Given a price rule of 1,000 micro per 1k prompt and 2,000 per 1k completion with margin 1,000 bps, then a request with known tokens charges exactly the rounded integer amount.
- Given a replay of the same metering, then `usage_records.request_id` uniqueness prevents a double charge.

### E6-02 — Pricing is append-only
- Given a new price rule, then previous usage still resolves the old rule id and the old invoice is explainable.

---

## E7 — Admin console

### E7-01 — Catalog management
- Given a provider, then I can create/disable it and its routes without a restart (registry reload).
- Given an alias with no route or no price, then the console flags it as un-callable.

### E7-02 — Settings
- Given I change `marginBps` or a rate limit, then new requests use it and already-settled usage is untouched.
- Given an invalid env override, then it is ignored with a warning rather than silently clamped.

### E7-03 — User management
- Given a user, then I can promote/demote, disable with a reason, re-enable, revoke sessions and view their ledger.
- Given I try to disable or demote myself, or the last enabled admin, then it is refused.
- Given a disabled user, then `/console/me` returns `401 "This account has been disabled by an administrator"` and their API keys stop working immediately.

---

## E8 — Usage & analytics

### E8-01 — Usage log and export
- Given requests have run, then the usage page lists model, provider, tokens, charge and status with paging and filters.
- Given I export, then the CSV parses and matches the filtered rows.

---

## E9 — Platform ops

### E9-01 — Health, metrics, bench
- Given the API runs, then `/healthz`, `/readyz` (DB + Redis) and `/metrics` respond; `/metrics` is token-gated.
- Given `pnpm bench`, then it fails when p97.5 exceeds the budget and excludes 429s from the failure count.

### E9-02 — Held funds are never stranded
- Given a request crashes after reserving, then the reaper releases the hold.

### E9-03 — Reconciliation
- Given provider data differs from the ledger, then the reconciliation view lists the unmatched rows and skips synthetic ids.

---

## E10 — Developer experience

### E10-01 — Contract and SDK
- Given the API builds, then `pnpm openapi` produces a 37-path contract and CI fails on drift.
- Given `@gateway/sdk`, then a chat call typechecks against the generated types.

### E10-02 — Documentation
- Given a new user, then [14 — User Guide](../../14-user-guide.md) takes them from signup to a billed call and explains every error code.
- Given an operator, then [15 — Admin Guide](../../15-admin-guide.md) covers catalog, pricing, payments, users and incidents.

---

## E11 — Console experience

### E11-01 — Public pages
- Given a visitor, then the landing page, catalog, model detail and price list render without signing in and work at 390 px.

### E11-02 — Playground
- Given a signed-in user, then the playground streams a reply, shows usage and charge, and needs no API key.

### E11-03 — Landing motion
- Given the landing page, then the 3D scene animates, pauses off-screen and in hidden tabs, and renders one static frame under `prefers-reduced-motion`.

---

## E12 — Governance & policy

### E12-01 — Policy surfaces
- Given the product policy (no refunds, no tax, no KYC, all countries), then the pricing and credits pages state it plainly and no surface promises a refund.
