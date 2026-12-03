import { useMemo, useState } from 'react';
import { EmptyState, ErrorBox, Loading, PageHeader, Snippet, TableWrap } from '../components/ui';
import { useApi } from '../hooks/useApi';
import { usePersistentState } from '../hooks/usePersistentState';
import { chatSnippet } from '../snippets';
import type { ApiKeyRecord, PublicModel } from '../types';

const MODEL_COLOURS = [
  '#0ea5e9', '#7c3aed', '#16a34a', '#f97316', '#db2777', '#0f766e', '#ca8a04', '#4f46e5',
];

type View = 'cards' | 'table';
type SortKey = 'alias' | 'provider' | 'context' | 'prompt' | 'completion';
type SortDir = 'asc' | 'desc';

/** Cards stay the default; the table is a denser comparison view, remembered per browser. */
const VIEW_KEY = 'gateway.models.view';
const VIEWS = ['cards', 'table'] as const;

const COLUMNS: readonly { key: SortKey; label: string; numeric?: boolean }[] = [
  { key: 'alias', label: 'Alias' },
  { key: 'provider', label: 'Provider' },
  { key: 'context', label: 'Context', numeric: true },
  { key: 'prompt', label: 'Prompt / 1M', numeric: true },
  { key: 'completion', label: 'Completion / 1M', numeric: true },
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

function perMillion(value: string): string {
  return `$${Number(value).toFixed(2)}`;
}

/**
 * The value a column sorts on. `null` means "not comparable" (no context window published, no
 * pricing rule yet) and is kept at the bottom in both directions rather than pretending to be 0.
 */
function sortValue(model: PublicModel, key: SortKey): string | number | null {
  switch (key) {
    case 'alias':
      return model.id.toLowerCase();
    case 'provider':
      return model.provider.name.toLowerCase();
    case 'context':
      return model.contextWindow;
    case 'prompt':
      return model.pricing ? Number(model.pricing.promptUsdPer1M) : null;
    case 'completion':
      return model.pricing ? Number(model.pricing.completionUsdPer1M) : null;
  }
}

function compareModels(a: PublicModel, b: PublicModel, key: SortKey, dir: SortDir): number {
  const left = sortValue(a, key);
  const right = sortValue(b, key);
  if (left === null || right === null) {
    if (left === right) return 0;
    return left === null ? 1 : -1;
  }
  const base =
    typeof left === 'number' && typeof right === 'number'
      ? left - right
      : String(left).localeCompare(String(right));
  return dir === 'asc' ? base : -base;
}

export function ModelsPage({ signedIn = true }: { signedIn?: boolean }) {
  const models = useApi<{ data: PublicModel[] }>('/public/models');
  const keys = useApi<{ data: ApiKeyRecord[] }>(signedIn ? '/console/keys' : null);
  const [query, setQuery] = useState('');
  const [provider, setProvider] = useState('all');
  const [view, setView] = usePersistentState<View>(VIEW_KEY, 'cards', VIEWS);
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: 'alias', dir: 'asc' });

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

  // Sorting is a view concern only: both views read the same filtered order.
  const sorted = useMemo(
    () => [...visible].sort((a, b) => compareModels(a, b, sort.key, sort.dir)),
    [visible, sort],
  );

  const toggleSort = (key: SortKey) =>
    setSort((current) =>
      current.key === key
        ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: 'asc' },
    );

  const total = models.data?.data.length ?? 0;
  const sortedLabel = COLUMNS.find((column) => column.key === sort.key)?.label ?? 'Alias';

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
              aria-pressed={provider === 'all'}
              onClick={() => setProvider('all')}
            >
              <span>All providers</span>
              <span className="filter-count">{total}</span>
            </button>
            {providers.map(([name, count]) => (
              <button
                key={name}
                type="button"
                className={provider === name ? 'filter-item active' : 'filter-item'}
                aria-pressed={provider === name}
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
              aria-label="Search models by alias or provider"
            />
            <span className="muted small" role="status" aria-live="polite">
              {models.loading ? 'Loading...' : `${visible.length} of ${total}`}
            </span>
            <div className="view-toggle" role="group" aria-label="Result view">
              <button
                type="button"
                className={view === 'cards' ? 'active' : undefined}
                aria-pressed={view === 'cards'}
                aria-controls="model-results"
                onClick={() => setView('cards')}
              >
                Cards
              </button>
              <button
                type="button"
                className={view === 'table' ? 'active' : undefined}
                aria-pressed={view === 'table'}
                aria-controls="model-results"
                onClick={() => setView('table')}
              >
                Table
              </button>
            </div>
          </div>

          {models.loading && <Loading label="Loading catalog..." />}

          {!models.loading && visible.length === 0 && (
            <EmptyState
              title="No models match"
              hint={
                total
                  ? 'Clear the search or pick another provider.'
                  : 'An admin has not enabled any aliases yet. Seed the catalog with `pnpm catalog:seed`.'
              }
              action={
                total > 0 ? (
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

          {visible.length > 0 && (
            <div id="model-results">
              {view === 'cards' ? (
                <ul className="model-list">
                  {sorted.map((model) => (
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
                          {model.pricing
                            ? ` · margin ${(model.pricing.marginBps / 100).toFixed(0)}%`
                            : ''}
                        </p>
                        <p className="model-price">{priceLabel(model.pricing)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <>
                  <TableWrap stackMobile>
                    <table className="model-table">
                      <caption className="sr-only">
                        Models, sorted by {sortedLabel}{' '}
                        {sort.dir === 'asc' ? 'ascending' : 'descending'}
                      </caption>
                      <thead>
                        <tr>
                          {COLUMNS.map((column) => {
                            const active = sort.key === column.key;
                            return (
                              <th
                                key={column.key}
                                scope="col"
                                className={column.numeric ? 'num' : undefined}
                                aria-sort={
                                  active
                                    ? sort.dir === 'asc'
                                      ? 'ascending'
                                      : 'descending'
                                    : 'none'
                                }
                              >
                                <button
                                  type="button"
                                  className={active ? 'sort-button active' : 'sort-button'}
                                  onClick={() => toggleSort(column.key)}
                                >
                                  {column.label}
                                  <span className="sort-arrow" aria-hidden="true">
                                    {active ? (sort.dir === 'asc' ? '↑' : '↓') : '↕'}
                                  </span>
                                </button>
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {sorted.map((model) => (
                          <tr key={model.id}>
                            <td data-label="Alias">
                              <a
                                className="mono"
                                href={`#/models/${encodeURIComponent(model.id)}`}
                                title={model.id}
                              >
                                {model.id}
                              </a>
                            </td>
                            <td className="muted" data-label="Provider">
                              {model.provider.name}
                            </td>
                            <td className="num" data-label="Context">
                              {model.contextWindow ? model.contextWindow.toLocaleString() : '—'}
                            </td>
                            <td className="num mono" data-label="Prompt / 1M">
                              {model.pricing ? perMillion(model.pricing.promptUsdPer1M) : '—'}
                            </td>
                            <td className="num mono" data-label="Completion / 1M">
                              {model.pricing ? perMillion(model.pricing.completionUsdPer1M) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableWrap>
                  <p className="muted small table-note">
                    Prices per 1M tokens, platform margin included. Rows without a pricing rule
                    show &ldquo;—&rdquo; and are rejected by the billing path rather than served
                    free.
                  </p>
                </>
              )}
            </div>
          )}

          <div className="card">
            <div className="card-head">
              <div className="card-title">
                <h3>Call any alias</h3>
                <p className="muted small">
                  {activePrefix
                    ? `Using your key ${activePrefix}...`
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
