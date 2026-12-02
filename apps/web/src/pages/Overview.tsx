import { microToUsd } from '../api';
import { Card, ErrorBox, Loading, PageHeader, Snippet, StatCard } from '../components/ui';
import { useApi } from '../hooks/useApi';
import { chatSnippet } from '../snippets';
import type { ApiKeyRecord, Me, Usage } from '../types';

export function OverviewPage({ me }: { me: Me }) {
  const keys = useApi<{ data: ApiKeyRecord[] }>('/console/keys');
  const usage = useApi<Usage>('/console/usage');

  const activeKeys = (keys.data?.data ?? []).filter((key) => !key.revokedAt);
  const firstKey = activeKeys[0];
  const snippet = chatSnippet(firstKey?.prefix);
  const requestCount = usage.data?.totals.requests ?? 0;

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Console"
        title={`Welcome back, ${me.user.name || me.user.email}`}
        description="Balance, keys and traffic at a glance. Every request is billed from prepaid credit."
        actions={
          <a className="button primary" href="#/keys">
            Create an API key
          </a>
        }
      />

      <section className="grid" aria-label="Account summary">
        <StatCard label="Available credit" value={`${microToUsd(me.balance.availableMicro)} USD`} />
        <StatCard label="Reserved (in flight)" value={`${microToUsd(me.balance.reservedMicro)} USD`} hint="Held while a request runs." />
        <StatCard
          label="Active keys"
          value={keys.loading ? '—' : activeKeys.length}
          hint={activeKeys.length === 0 ? 'None yet — create one to authenticate.' : undefined}
        />
        <StatCard
          label="Requests"
          value={usage.loading ? '—' : requestCount}
          hint={usage.data ? `charged ${usage.data.totals.chargedUsd} USD` : undefined}
        />
      </section>

      {(keys.error || usage.error) && (
        <ErrorBox
          message={keys.error ?? usage.error ?? 'Could not load'}
          onRetry={() => {
            keys.reload();
            usage.reload();
          }}
        />
      )}

      <Card
        title="First request"
        description="The gateway is OpenAI-compatible: point an existing client at this origin with your key."
        actions={
          <a className="ghost button" href="#/models">
            Model IDs
          </a>
        }
      >
        <Snippet code={snippet} label="Copy the chat completion example" />
        <ol className="steps">
          <li>
            <strong>Authenticate</strong> with <code>Authorization: Bearer</code> and a key from{' '}
            <a className="link" href="#/keys">
              API keys
            </a>
            .
          </li>
          <li>
            <strong>Pick a model</strong> from <code>GET /v1/models</code> (see{' '}
            <a className="link" href="#/models">
              Models
            </a>
            ).
          </li>
          <li>
            <strong>Watch usage</strong> land in{' '}
            <a className="link" href="#/usage">
              Usage
            </a>{' '}
            as each request settles.
          </li>
        </ol>
      </Card>

      <Card title="Credit status" description="Prepaid only — there are no unpaid requests.">
        {usage.loading ? (
          <Loading />
        ) : (
          <dl className="kv">
            <div>
              <dt>Available</dt>
              <dd className="mono">{microToUsd(me.balance.availableMicro)} USD</dd>
            </div>
            <div>
              <dt>Reserved</dt>
              <dd className="mono">{microToUsd(me.balance.reservedMicro)} USD</dd>
            </div>
            <div>
              <dt>Charged lifetime</dt>
              <dd className="mono">{usage.data?.totals.chargedUsd ?? '0.000000'} USD</dd>
            </div>
            <div>
              <dt>Provider cost lifetime</dt>
              <dd className="mono">{usage.data?.totals.costUsd ?? '0.000000'} USD</dd>
            </div>
          </dl>
        )}
        <p className="muted small">
          Low balance?{' '}
          <a className="link" href="#/credits">
            Create a crypto top-up invoice
          </a>
          .
        </p>
      </Card>
    </div>
  );
}
