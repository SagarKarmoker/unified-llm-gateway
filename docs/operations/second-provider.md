# Runbook — Onboarding a second provider (10 minutes)

**Goal:** add a second OpenAI-compatible provider to the live catalog without downtime, prove it
serves traffic, and know how to take it back out.
**Applies to:** providers that expose an OpenAI-shaped `/chat/completions` (Groq, Together, Fireworks,
vLLM, Ollama's compat layer, another OpenAI account…).
**Related:** [Provider outage](./runbooks/provider-outage.md) · [ADR-0010](../adr/0010-db-driven-provider-catalog.md) · [ADR-0008](../adr/0008-admin-editable-settings.md)

The catalog is database-driven: the api reads `providers`, `models`, `model_routes` and
`pricing_rules`. No deploy is needed to add a provider — only a registry reload and an env var.

---

## 0. Preconditions (1 min)

- You are on the host with the repo and `.env` present (`DATABASE_URL` points at the target DB).
- You have a **server-side API key** for the new provider. Never put it in the database or a PR.
- The existing api is healthy: `GET /readyz` returns `ready` and `/v1/models` answers.
- The mock provider (`mock` / `mock/echo`) stays registered for tests. Do not remove it and do not
  point it at a real upstream.

Provider costs, in **micro-USD per 1k tokens**, come from the provider's price list. 1 USD =
1,000,000 micro-USD, so `$0.05 / 1M tokens` is `50` micro per 1k tokens. Keep integer math — never
floats on the money path.

---

## 1. Add the credential env var (1 min)

Export it in the api's environment (compose `.env`, systemd unit, or the secret manager that feeds
them), then recreate/restart the api so the process sees it:

```bash
# Example: Groq
GROQ_API_KEY=gsk_...            # add to .env (never commit .env)
pnpm compose:up                 # or restart the api service
```

The database stores only the **name** of the variable (`credentials_env`), never its value. If the
variable is missing, the catalog loader logs `provider_missing_credentials` and skips that provider
at startup — the rest of the catalog still serves traffic.

Optional, only if the provider's tokenizer is unusually dense or sparse:

```bash
# characters per token used when the provider omits usage; default is 4
TOKEN_CHARS_PER_TOKEN_GROQ=3.5
```

The key suffix is the provider id, uppercased with non-alphanumerics replaced by `_`
(`my-provider.v2` → `TOKEN_CHARS_PER_TOKEN_MY_PROVIDER_V2`). Invalid values fall back to 4.

---

## 2. Register provider + alias + route + pricing (1 min)

Dry-run first. It executes every write inside one transaction and rolls it back:

```bash
node scripts/add-provider.mjs \
  --id groq --name "Groq" \
  --base-url https://api.groq.com/openai/v1 \
  --credential-env GROQ_API_KEY \
  --alias meta/llama-3.1-8b-instruct \
  --model llama-3.1-8b-instant \
  --prompt-micro-per-1k 50000 \
  --completion-micro-per-1k 80000 \
  --margin-bps 1000 \
  --priority 200 --route-priority 100 \
  --dry-run
```

Check the printed plan, then drop `--dry-run`. The script is **idempotent**: re-running with the
same flags updates the provider/base URL/credential/priorities and the route, reuses the model row,
and does **not** append a duplicate pricing rule. A re-run never re-enables a provider or route an
admin deliberately disabled. Any failure rolls the whole transaction back.

What it writes:

| Table | Row | Notes |
|---|---|---|
| `providers` | `id`, `name`, `adapter='openai'`, `base_url`, `credentials_env`, `priority`, `enabled=true` | first insert only; enabled is not clobbered later |
| `models` | `id = alias`, optional `context_window` | public alias users request |
| `model_routes` | `(alias, provider_id)`, `provider_model`, `priority` | lower priority wins failover |
| `pricing_rules` | margin bps, prompt/completion micro per 1k | append-only; latest row wins |

`--help` lists every flag and the validation rules. Exit codes: `0` success, `1` runtime/DB error,
`2` validation error.

> The alias may already be served by another provider. That is the point: the new route participates
> in failover. Existing routes are untouched.

---

## 3. Reload and verify the catalog (1 min)

The api caches the registry, so reload it (admin session required):

```bash
curl -sS -X POST http://localhost:3000/admin/registry/reload -b admin.cookies
# {"providers":2,"models":3,...}
curl -sS http://localhost:3000/v1/models -H "authorization: Bearer $GATEWAY_KEY"
```

Alternatively restart the api; both paths run the same loader. Confirm:

- `GET /admin/providers` shows the new row, `enabled=true`, expected `priority`.
- `GET /admin/models/:alias/pricing` shows the new rule with the expected margin and rates.
- The api log has no `provider_adapter_unknown` / `provider_missing_credentials` warnings.

---

## 4. Smoke the real provider (2 min)

Use a funded test key. Set `request_id` via the SDK/client or use the smoke script shape:

```bash
curl -sS http://localhost:3000/v1/chat/completions \
  -H "authorization: Bearer $GATEWAY_KEY" \
  -H 'content-type: application/json' \
  -d '{"model":"meta/llama-3.1-8b-instruct","messages":[{"role":"user","content":"Reply with OK"}],"max_tokens":8}'
```

Check, in order:

1. HTTP 200 with `choices[0].message.content`.
2. The response `usage` carries non-zero prompt/completion tokens. If the provider omitted usage,
   the fallback heuristic fills it in — the numbers should still look sane for the prompt length
   (roughly one token per 4 characters, minimum 1 for non-empty text).
3. `GET /v1/credits/balance` drops by the expected amount (micro-USD micro-precision).
4. A `usage_records` row exists for the request with `provider = 'groq'`, and the ledger settled
   exactly once (`ledger_entries` has one debit for the request ref; no open hold).
5. `GET /admin/reconciliation` still reports no anomalies.

To prove the new provider specifically served it, temporarily disable the existing route/provider
for that alias (step 6, plan B) or inspect `usage_records.provider` / `gateway_requests_total` in
`/metrics`.

---

## 5. Pricing sanity check (1 min)

The ledger charges `applyMargin(cost, marginBps)` where cost is:

```
cost_micro = prompt_tokens     * cost_prompt_micro_per_1k     / 1000
           + completion_tokens * cost_completion_micro_per_1k / 1000
price_micro = cost_micro * (10000 + margin_bps) / 10000   (half-up rounding)
```

Example: 100 prompt + 50 completion tokens at 50,000 / 80,000 micro per 1k, 1,000 bps margin:

```
cost  = 100*50,000/1000 + 50*80,000/1000 = 5,000 + 4,000 = 9,000 micro ($0.009)
price = 9,000 * 1.10 = 9,900 micro ($0.0099)
```

Verify against a real response before announcing the model:

- Get the provider's published price per 1M tokens and convert: `price_per_1M / 1000 = micro/1k`.
- Compare one smoke request's `cost_micro`/`price_micro` to the formula above.
- If the rates are wrong, **do not edit the existing row** (pricing is append-only). Add a new rule
  with `POST /admin/pricing` (or re-run `add-provider.mjs` with corrected rates) and reload.

A model with no pricing rule but an adapter that `requiresPricing` returns
`pricing_not_configured` (503) instead of serving free traffic. That is the intended safety net.

---

## 6. Failover order (1 min)

For one alias, candidates are ordered by **route priority, then provider priority, then id**
(lower value first). The circuit breaker skips a provider that is open; failover happens only
before the first streamed token.

Plan A — keep both providers, make the new one primary:

```bash
# Admin API: lower route priority for the new provider, raise the old one.
# POST/PATCH route rows, then reload.
curl -sS -X POST http://localhost:3000/admin/registry/reload -b admin.cookies
```

Plan B — prove the new provider can carry the alias alone:

```bash
# disable the old provider (or its route), reload, run the smoke request
curl -sS -X PATCH http://localhost:3000/admin/providers/<old-id> \
  -H 'content-type: application/json' -b admin.cookies -d '{"enabled":false}'
curl -sS -X POST http://localhost:3000/admin/registry/reload -b admin.cookies
```

Expected: the alias still answers, `usage_records.provider` is the new id, `/metrics` shows traffic
for it, and the ledger stays balanced. Re-enable the old provider and reload to restore the pair.

---

## 7. Rollback (2 min, any time)

Choose the smallest action that fixes the problem:

1. **Stop routing to it** (keeps history and pricing):

   ```bash
   curl -sS -X PATCH http://localhost:3000/admin/providers/<id> \
     -H 'content-type: application/json' -b admin.cookies -d '{"enabled":false}'
   curl -sS -X POST http://localhost:3000/admin/registry/reload -b admin.cookies
   ```

2. **Remove one alias route**, keeping the provider for other aliases:

   ```bash
   curl -sS -X DELETE http://localhost:3000/admin/models/<alias>/routes/<id> -b admin.cookies
   curl -sS -X POST http://localhost:3000/admin/registry/reload -b admin.cookies
   ```

3. **Full removal** (last resort, only after no route references it):

   ```sql
   BEGIN;
   DELETE FROM pricing_rules WHERE model_id = '<alias>';   -- only if the alias goes away
   DELETE FROM model_routes WHERE provider_id = '<id>';
   DELETE FROM providers    WHERE id = '<id>';
   COMMIT;
   ```

   Then reload the registry and remove the credential env var. Do not delete `usage_records` or
   ledger rows: they are the audit trail and the money history.

After any rollback: rerun the smoke request against the alias, confirm 200, confirm
`GET /admin/reconciliation` is clean, and record the window in the incident/delivery log.

---

## Troubleshooting

| Symptom | Likely cause | Action |
|---|---|---|
| `pricing_not_configured` (503) | model has no rule and adapter requires pricing | add a `pricing_rules` row (step 2/5) |
| `provider_unavailable` with status 401/403 | key missing, expired, or wrong env var | fix the env var, restart, reload |
| `provider_unavailable` with status 404 | `provider_model` id is wrong for that provider | correct `model_routes.provider_model`, reload |
| `model_not_allowed` (403) on the alias | no enabled route, or alias typo | check `models`/`model_routes` enabled flags |
| provider never appears in `/v1/models` | credential env var not visible to the process | restart api; check loader warnings |
| provider skipped after reload | catalog loader warned `provider_missing_credentials` | export the env var in the api's environment |
| token counts look too low/high | provider omitted usage and tokenizer differs | set `TOKEN_CHARS_PER_TOKEN_<ID>`, verify with one smoke request |

## Notes

- The **mock provider** (`mock` / `mock/echo`, adapter `mock`) remains available for local dev, CI
  and E2E. It has deterministic token counts and pricing, so tests must not depend on a real
  provider; leave it registered.
- Provider request options the adapter accepts today: `temperature`, `max_tokens`,
  `max_completion_tokens`, `top_p`, `stop`, `tools`, `tool_choice`, `response_format`, `seed`,
  `presence_penalty`, `frequency_penalty`, `user`, `n=1`. Unsupported values are rejected with
  `invalid_request` before any network call. Upstream status codes map onto stable gateway codes
  (`invalid_request`, `model_not_allowed`, `upstream_timeout`, `provider_unavailable`).
