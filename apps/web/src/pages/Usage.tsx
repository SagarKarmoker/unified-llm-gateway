import { useState } from 'react';
import { timestamp } from '../api';
import {
  Card,
  EmptyState,
  ErrorBox,
  Loading,
  PageHeader,
  StatCard,
  TableWrap,
} from '../components/ui';
import { useApi } from '../hooks/useApi';
import { chatSnippet } from '../snippets';
import type { Usage } from '../types';

const PAGE_SIZE = 20;

export function UsagePage() {
  const [offset, setOffset] = useState(0);
  const [draftModel, setDraftModel] = useState('');
  const [model, setModel] = useState('');

  const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
  if (model) params.set('model', model);

  const usage = useApi<Usage>(`/console/usage?${params.toString()}`);
  const rows = usage.data?.data ?? [];
  const totals = usage.data?.totals;
  const page = usage.data?.page;

  const total = page?.total ?? rows.length;
  const from = total === 0 ? 0 : offset + 1;
  const to = offset + rows.length;
  const canPrev = offset > 0;
  const canNext = page ? offset + page.limit < page.total : rows.length === PAGE_SIZE;

  const applyFilter = (event: React.FormEvent) => {
    event.preventDefault();
    setModel(draftModel.trim());
    setOffset(0);
  };

  const clearFilter = () => {
    setDraftModel('');
    setModel('');
    setOffset(0);
  };

  const step = (direction: -1 | 1) => setOffset((value) => Math.max(0, value + direction * PAGE_SIZE));

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Metering"
        title="Usage"
        description="Settled requests, newest first, with the tokens billed and the exact price charged."
        actions={
          <button type="button" className="ghost" onClick={usage.reload} disabled={usage.loading}>
            {usage.loading ? 'Refreshing...' : 'Refresh'}
          </button>
        }
      />

      <section className="grid" aria-label="Lifetime totals">
        <StatCard
          label="Requests"
          value={totals?.requests ?? '—'}
          hint="All time, every model — the filter does not change these."
        />
        <StatCard label="Charged" value={`${totals?.chargedUsd ?? '0.000000'} USD`} />
        <StatCard
          label="Provider cost"
          value={`${totals?.costUsd ?? '0.000000'} USD`}
          hint="What upstream usage cost us."
        />
      </section>

      {usage.error && <ErrorBox message={usage.error} onRetry={usage.reload} />}

      <Card
        title="Recent requests"
        description="Token counts are prompt / completion. Filter by the exact model alias."
        actions={
          <form className="filter-row" onSubmit={applyFilter}>
            <label>
              Model alias
              <input
                value={draftModel}
                onChange={(event) => setDraftModel(event.target.value)}
                placeholder="openai/gpt-4o-mini"
                aria-label="Filter by exact model alias"
                spellCheck={false}
              />
            </label>
            <button className="primary" type="submit" disabled={usage.loading}>
              Apply
            </button>
            {(model || draftModel) && (
              <button type="button" className="ghost" onClick={clearFilter}>
                Clear
              </button>
            )}
          </form>
        }
      >
        {model && (
          <p className="muted small">
            Showing <code className="inline-code">{model}</code> only — {total} matching request
            {total === 1 ? '' : 's'}.
          </p>
        )}

        {usage.loading && rows.length === 0 ? (
          <Loading label="Loading usage..." />
        ) : rows.length === 0 ? (
          <EmptyState
            title={model ? 'No requests for that model' : 'No requests yet'}
            hint={
              model
                ? 'The filter is an exact alias match; clear it to see everything.'
                : 'Send one chat completion and its tokens, provider and charge appear here.'
            }
            action={
              model ? (
                <button type="button" className="ghost" onClick={clearFilter}>
                  Clear filter
                </button>
              ) : (
                <code className="inline-code">{chatSnippet().split('\n')[0]}</code>
              )
            }
          />
        ) : (
          <>
            <TableWrap>
              <table>
                <caption className="sr-only">Settled requests, newest first</caption>
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">Model</th>
                    <th scope="col">Provider</th>
                    <th scope="col" className="num">
                      Prompt
                    </th>
                    <th scope="col" className="num">
                      Completion
                    </th>
                    <th scope="col" className="num">
                      Charged
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="muted nowrap">{timestamp(row.createdAt)}</td>
                      <td className="mono">{row.model}</td>
                      <td className="mono muted">{row.provider}</td>
                      <td className="num">{row.promptTokens.toLocaleString()}</td>
                      <td className="num">{row.completionTokens.toLocaleString()}</td>
                      <td className="num mono">{row.chargedUsd}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>

            {page && (
              <nav className="pager" aria-label="Usage pages">
                <span className="muted small">
                  {from}–{to} of {total.toLocaleString()}
                </span>
                <button type="button" className="ghost" onClick={() => step(-1)} disabled={!canPrev || usage.loading}>
                  Previous
                </button>
                <button type="button" className="ghost" onClick={() => step(1)} disabled={!canNext || usage.loading}>
                  Next
                </button>
              </nav>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
