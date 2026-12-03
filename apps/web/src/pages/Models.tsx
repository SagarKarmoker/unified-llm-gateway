import { useMemo, useState } from 'react';
import { EmptyState, ErrorBox, Loading, PageHeader, Snippet } from '../components/ui';
import { useApi } from '../hooks/useApi';
import { chatSnippet } from '../snippets';
import type { ApiKeyRecord, PublicModel } from '../types';

const MODEL_COLOURS = [
  '#0ea5e9', '#7c3aed', '#16a34a', '#f97316', '#db2777', '#0f766e', '#ca8a04', '#4f46e5',
];

function colourFor(providerId: string): string {
  let hash = 0;
  for (const char of providerId) hash = (hash * 31 + char.charCodeAt(0)) % 997;
  return MODEL_COLOURS[hash % MODEL_COLOURS.length]!;
}

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(value);
}

function priceLabel(pricing: PublicModel['pricing']): string {
  if (!pricing) return 'Price on request';
  return `$${Number(pricing.promptUsdPer1M).toFixed(2)}/M in · $${Number(
    pricing.completionUsdPer1M,
  ).toFixed(2)}/M out`;
}

export function ModelsPage({ signedIn = true }: { signedIn?: boolean }) {
  const models = useApi<{ data: PublicModel[] }>('/public/models');
  const keys = useApi<{ data: ApiKeyRecord[] }>(signedIn ? '/console/keys' : null);
  const [query, setQuery] = useState('');
  const [provider, setProvider] = useState('all');

  const activePrefix = (keys.data?.data ?? []).find((key) => !key.revokedAt)?.prefix;

  const providers = useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of models.data?.data ?? []) {
      counts.set(model.provider.name, (counts.get(model.provider.name) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [models.data]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (models.data?.data ?? []).filter((model) => {
      if (provider !== 'all' && model.provider.name !== provider) return false;
      if (!needle) return true;
      return (
        model.id.toLowerCase().includes(needle) ||
        model.provider.name.toLowerCase().includes(needle)
      );
    });
  }, [models.data, provider, query]);

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Catalog"
        title="Models"
        description="Every alias your account can call, with the list price after platform margin. One OpenAI-compatible endpoint, many providers behind it."
        actions={
          <a className="button" href="/docs" target="_blank" rel="noreferrer">
            API reference ↗
          </a>
        }
      />

      {models.error && <ErrorBox message={models.error} onRetry={models.reload} />}

      <div className="catalog">
        <aside className="catalog-side" aria-label="Filters">
          <div className="filter-group">
            <span className="filter-label">Provider</span>
            <button
              type="button"
              className={provider === 'all' ? 'filter-item active' : 'filter-item'}
              onClick={() => setProvider('all')}
            >
              <span>All providers</span>
              <span className="filter-count">{models.data?.data.length ?? 0}</span>
            </button>
            {providers.map(([name, count]) => (
              <button
                key={name}
                type="button"
                className={provider === name ? 'filter-item active' : 'filter-item'}
                onClick={() => setProvider(name)}
              >
                <span>{name}</span>
                <span className="filter-count">{count}</span>
              </button>
            ))}
          </div>
          <p className="muted small catalog-note">
            Prices are per 1M tokens and already include the platform margin. Billing is per token,
            rounded up at settlement.
          </p>
        </aside>

        <section className="catalog-main" aria-label="Model list">
          <div className="catalog-toolbar">
            <input
              type="search"
              className="search"
              placeholder="Search models or providers..."
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label="Search models"
            />
            <span className="muted small">
              {models.loading ? 'Loading...' : `${visible.length} of ${models.data?.data.length ?? 0}`}
            </span>
          </div>

          {models.loading && <Loading label="Loading catalog..." />}

          {!models.loading && visible.length === 0 && (
            <EmptyState
              title="No models match"
              hint={
                models.data?.data.length
                  ? 'Clear the search or pick another provider.'
                  : 'An admin has not enabled any aliases yet. Seed the catalog with `pnpm catalog:seed`.'
              }
              action={
                (models.data?.data.length ?? 0) > 0 ? (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      setQuery('');
                      setProvider('all');
                    }}
                  >
                    Clear filters
                  </button>
                ) : undefined
              }
            />
          )}

          <ul className="model-list">
            {visible.map((model) => (
              <li className="model-card" key={model.id}>
                <span
                  className="provider-logo"
                  style={{ background: colourFor(model.provider.id) }}
                  aria-hidden="true"
                >
                  {model.provider.name.slice(0, 1).toUpperCase()}
                </span>
                <div className="model-body">
                  <div className="model-title-row">
                    <h3>
                      <a href={`#/models/${encodeURIComponent(model.id)}`}>{model.id}</a>
                    </h3>
                    {model.routes > 1 && (
                      <span className="badge">{model.routes} routes</span>
                    )}
                    {model.contextWindow && (
                      <span className="badge">{compactNumber(model.contextWindow)} ctx</span>
                    )}
                  </div>
                  <p className="muted small">
                    by {model.provider.name}
                    {model.pricing ? ` · margin ${(model.pricing.marginBps / 100).toFixed(0)}%` : ''}
                  </p>
                  <p className="model-price">{priceLabel(model.pricing)}</p>
                </div>
              </li>
            ))}
          </ul>

          <div className="card">
            <div className="card-head">
              <div className="card-title">
                <h3>Call any alias</h3>
                <p className="muted small">
                  {activePrefix
                    ? `Using your key ${activePrefix}…`
                    : signedIn
                      ? 'Create an API key to run this request.'
                      : 'Create an account to get a key and run this request.'}
                </p>
              </div>
              {!activePrefix && (
                <a className="button primary" href={signedIn ? '#/keys' : '#/signup'}>
                  {signedIn ? 'Create key' : 'Get a key'}
                </a>
              )}
            </div>
            <Snippet code={chatSnippet(activePrefix)} label="Copy the chat completion request" />
          </div>
        </section>
      </div>
    </div>
  );
}
