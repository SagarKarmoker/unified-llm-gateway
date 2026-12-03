# Threat model

**Phase:** P2 · **Owner:** Tech Lead · **Status:** v1.0 · **Review:** per release, and on any new
public surface
Companion: [HLD](./hld.md) · [LLD](./lld.md) · [12 — Risk register](../12-risk-register.md) ·
[Index](../index.md)

- [← Prev](./erd.md) · [Index](../index.md)

---

## 1. Assets and their value

| Asset | Why it matters | Where it lives |
|---|---|---|
| Customer balance (micro-USD) | Direct money | `ledger_accounts` |
| Ledger entries + holds | The audit trail that proves money movements | `ledger_entries`, `holds` |
| Provider credentials | Spend and denial-of-service target | Environment / secret store |
| API keys | Spend the account's balance | `api_keys` (hash only) |
| Customer prompts/completions | Confidential business content | In transit and in memory only |
| Account/session data | Impersonation, PII | `user`, `session` |
| Payment webhook integrity | Free-token farming | IPN route + HMAC secret |

---

## 2. Threats and controls

| # | Threat | Control | Residual risk |
|---|---|---|---|
| T1 | **API key leakage** | scrypt at rest, shown once, prefix display, per-key scopes, per-key rate limits, revoke + cache eviction, disable account | A leaked key spends until revoked — mitigated by usage alerts |
| T2 | **Double credit via IPN replay** | HMAC-SHA512 over the raw body, replay window (`ipnMaxAgeSeconds`), unique `payment_intents.external_id` + unique ledger `(user, kind, ref)`, raw events stored | None known; covered by the replay suite |
| T3 | **Ledger tampering** | Append-only entries, no direct balance `UPDATE`, DB check constraints, row locks, every admin mutation audited | Requires DB access — a compromise at that level is out of scope |
| T4 | **Double spend under concurrency** | `SELECT … FOR UPDATE` on the account row, `available >= 0` check, hold unique on `(user, ref)` | Covered by the 20-way concurrency test |
| T5 | **Free-token farming / abuse** | Prepaid only, holds before the call, per-IP + per-key buckets, IPN IP bucket, negative-balance block, per-account request audit | Sybil accounts cost real crypto to fund — economically self-limiting |
| T6 | **Prompt injection → secret exfiltration** | Provider keys are never in a user-controlled path; no user input reaches a secret; provider base URLs are admin-only | Agentic tool use is out of scope in v1 |
| T7 | **SSRF via provider URLs** | `base_url` is admin-only config, scheme/host validated before use, no user-supplied URLs | An admin can misconfigure — audited |
| T8 | **DoS on streaming** | Body-size caps, per-key concurrency caps, provider timeouts, Redis token buckets, client-disconnect cancellation | A determined flood is absorbed by the reverse proxy |
| T9 | **PII in logs** | Structured logging with field redaction; prompts, completions, keys and emails are never logged in clear | Logs are as sensitive as the DB — restrict access |
| T10 | **Supply chain** | pnpm lockfile with `--frozen-lockfile`, audit in CI, pinned base images, zero runtime deps in the web bundle for the scene code | Standard npm risk |
| T11 | **Session hijack / fixation** | HTTP-only cookies, `revokeOtherSessions` on password change, per-session listing and revoke, disabled-account rejection in the session guard | Requires the cookie |
| T12 | **Privilege escalation to admin** | `role` is server-side only and never accepted from a client; `AdminGuard` on every admin route; self-demote and last-admin protection; audited role changes | An admin is trusted by definition |
| T13 | **Rate-limit bypass via spoofed IP** | `TRUST_PROXY_HEADERS=false` buckets on the socket peer; when enabled, only the proxy's forwarded header is honoured | A misconfigured proxy is a real risk — checked in the go-live checklist |
| T14 | **Pricing/limit tampering via settings** | Settings are admin-only, audited, env-overridable; invalid env values are ignored with a warning, never silently clamped | Requires admin |
| T15 | **Webhook endpoint abuse** | Dedicated IP bucket applied before HMAC verification, fail-open on Redis errors, body-size cap, signature required before any DB work | Volumetric floods are a proxy/WAF concern |

---

## 3. Attack trees (selected)

**Steal value without paying**

```
goal: obtain tokens without funding
├── forge an IPN ──────────────► T2: HMAC verify fails (401), nothing credited
├── replay a real IPN ─────────► T2: replay window + unique external_id, no second credit
├── race two requests ─────────► T4: row lock serialises; second reserve fails if unfunded
├── abuse the playground ──────► billed through the same ledger as /v1; needs a session and balance
└── farm free accounts ────────► prepaid only; funding each costs real crypto
```

**Escalate privilege**

```
goal: reach /admin/*
├── send role in a request body ──► ignored; `role` is server-side only
├── steal an admin session ───────► T11: revocable, listed, expired
├── disable the real admin ───────► refused: no self-disable, last-admin protected
└── use an API key on /admin ─────► rejected: session + role required
```

**Exfiltrate customer content**

```
goal: read prompts/completions
├── read the logs ────────────► T9: redaction; content never logged
├── read the DB ──────────────► usage rows hold tokens and cost, not text
└── intercept the wire ───────► TLS at the proxy; no plaintext provider leg without TLS
```

---

## 4. Trust boundaries and invariants to test

| Boundary | Invariant | Test |
|---|---|---|
| Client → `/v1` | A key can only spend its own account | API integration tests |
| Client → `/console` | A session cannot read another user's data | Console tests + `mapUserRow` scoping |
| Client → `/admin` | A non-admin cannot mutate anything | Admin guard tests |
| Provider → IPN | No credit without a valid signature and a known intent | `payments.test.ts`, `smoke-payments.sh` |
| Ledger | Balance never negative; entries explain the balance | Contract suite + reconciler |
| Router | No duplicate text after the first token | Failover tests |

---

## 5. Out of scope for v1

Nation-state adversaries, physical access, insider DB access, provider-side compromise, quantum
cryptography, and DDoS beyond what the edge proxy absorbs. Legal/compliance controls (tax, KYC) are
product decisions documented in [01 — Overview](../01-overview.md) §3.4.

---

## 6. Review checklist

- [ ] Every new public route is assigned to exactly one plane and guard set.
- [ ] New money movement goes through the ledger and is covered by an idempotency key.
- [ ] New admin mutations write an audit row.
- [ ] New logs contain no content, keys or emails.
- [ ] New outbound URLs are admin-configured and validated.
- [ ] Rate-limit buckets exist for any new unauthenticated surface.
