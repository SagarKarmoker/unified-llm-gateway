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

export function UsagePage() {
  const usage = useApi<Usage>('/console/usage');
  const rows = usage.data?.data ?? [];
  const totals = usage.data?.totals;

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Metering"
        title="Usage"
        description="The last 50 settled requests, with the tokens billed and the price charged."
        actions={
          <button type="button" className="ghost" onClick={usage.reload} disabled={usage.loading}>
            {usage.loading ? 'Refreshing…' : 'Refresh'}
          </button>
        }
      />

      <section className="grid" aria-label="Lifetime totals">
        <StatCard label="Requests" value={totals?.requests ?? '—'} />
        <StatCard label="Charged" value={`${totals?.chargedUsd ?? '0.000000'} USD`} />
        <StatCard
          label="Provider cost"
          value={`${totals?.costUsd ?? '0.000000'} USD`}
          hint="What upstream usage cost us."
        />
      </section>

      {usage.error && <ErrorBox message={usage.error} onRetry={usage.reload} />}

      <Card title="Recent requests" description="Newest first. Token counts are prompt / completion.">
        {usage.loading && rows.length === 0 ? (
          <Loading label="Loading usage…" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No requests yet"
            hint="Send one chat completion and its tokens, provider and charge appear here."
            action={<code className="inline-code">{chatSnippet().split('\n')[0]}</code>}
          />
        ) : (
          <TableWrap>
            <table>
              <caption className="sr-only">Recent settled requests</caption>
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
        )}
      </Card>
    </div>
  );
}
