# 0010. Provider routing comes from the database catalog

Status: Accepted
Date: 2026-12-02
Deciders: Tech Lead
Related: `providers`, `models`, `model_routes`, `apps/api/src/providers/catalog-loader.ts`,
ADR-0008

## Context
Admin CRUD existed for providers and models, but routing was a hard-coded registry. Enabling a
provider in the dashboard changed a table and nothing else. Failover also needs more than one
provider per public alias.

## Options
1. **Hard-coded registry with admin rows as documentation** — simple, but the admin surface lies.
2. **One provider per alias (`models.provider_id`)** — matches the first schema, cannot fail over.
3. **Alias metadata in `models`, provider bindings in `model_routes` (many per alias)** — supports
   failover and per-provider upstream ids; loader rebuilds the registry on demand.

## Decision
Option 3.

- `models` holds the public alias (enabled, context window) and nothing provider-specific.
- `model_routes(alias, provider_id, provider_model, priority, enabled)` binds aliases to providers;
  the primary key is `(alias, provider_id)`.
- `ProviderCatalogLoader` reads enabled providers (ordered by provider priority) and enabled routes,
  then builds `ConfiguredProvider` wrappers that rewrite the alias to the upstream model id.
- Adapters are selected by `providers.adapter`: `mock` works with no credentials;
  `openai`/`openai-compatible` need the env var named in `credentials_env` and are skipped (with a
  warning) when it is absent.
- `ProviderRegistryHolder` swaps the registry atomically; `POST /admin/registry/reload` and process
  start both call it, so no restart is needed.
- A fresh database falls back to the in-code `mock/echo` provider; `pnpm catalog:seed` writes the
  rows explicitly.

## Consequences
- Enabling/disabling a provider or route changes routing on the next reload, without a deploy.
- `openai`-style providers set `requiresPricing`: the platform cannot know their prices, so billing
  must resolve a `pricing_rules` entry (ADR-0008) rather than trusting the adapter's estimate.
- Failover order currently follows **provider** priority because the registry is a flat, ordered
  list; `model_routes.priority` is stored but not yet used for per-alias ordering (TD-33).
- A route pointing at a provider with a missing credential silently disappears from routing; the
  loader logs `provider_missing_credentials` so it is observable.
- The catalog is cached in memory per process; two processes could briefly disagree during a reload.
