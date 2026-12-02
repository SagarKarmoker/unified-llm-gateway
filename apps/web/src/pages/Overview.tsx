import { microToUsd, money } from '../api';
import { Sparkline, type SparkPoint } from '../components/Sparkline';
import { Card, EmptyState, ErrorBox, Loading, PageHeader, Snippet, StatCard } from '../components/ui';
import { useApi } from '../hooks/useApi';
import { chatSnippet } from '../snippets';
import type { ApiKeyRecord, DailyUsage, Me, Usage } from '../types';

const SPEND_WINDOW_DAYS = 30;

function shortDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function OverviewPage({ me }: { me: Me }) {
  const keys = useApi<{ data: ApiKeyRecord[] }>('/console/keys');
  const usage = useApi<Usage>('/console/usage?limit=20&offset=0');
  const daily = useApi<DailyUsage>(`/console/usage/daily?days=${SPEND_WINDOW_DAYS}`);

  const activeKeys = (keys.data?.data ?? []).filter((key) => !key.revokedAt);
  const firstKey = activeKeys[0];
  const snippet = chatSnippet(firstKey?.prefix);
  const requestCount = usage.data?.totals.requests ?? 0;

  const days = daily.data?.data ?? [];
  const spend: SparkPoint[] = days.map((point) => ({
    day: point.day,
    value: Number(point.chargedUsd),
  }));
  const windowSpend = spend.reduce((sum, point) => sum + point.value, 0);
  const windowRequests = days.reduce((sum, point) => sum + point.requests, 0);
  const peak = spend.reduce<SparkPoint | null>(
    (best, point) => (best === null || point.value > best.value ? point : best),
    null,
  );
  const firstDay = days[0]?.day;
  const lastDay = days.at(-1)?.day;
  const hasSpend = windowSpend > 0 || windowRequests > 0;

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

      {(keys.error || usage.error || daily.error) && (
        <ErrorBox
          message={keys.error ?? usage.error ?? daily.error ?? 'Could not load'}
          onRetry={() => {
            keys.reload();
            usage.reload();
            daily.reload();
          }}
        />
      )}

      <Card
        title={`Spend, last ${SPEND_WINDOW_DAYS} days`}
        description="Charged USD per UTC day. Holds are excluded — this is settled money."
        actions={
          <a className="ghost button" href="#/usage">
            Usage detail
          </a>
        }
      >
        {daily.loading && days.length === 0 ? (
          <Loading label="Loading spend..." />
        ) : !hasSpend ? (
          <EmptyState
            title="No spend yet"
            hint={`Nothing was charged between ${firstDay ? shortDay(firstDay) : 'today'} and ${lastDay ? shortDay(lastDay) : 'today'}. Send one request and the curve starts here.`}
          />
        ) : (
          <>
            <Sparkline
              points={spend}
              label={`Charged spend per day from ${firstDay ? shortDay(firstDay) : 'today'} to ${lastDay ? shortDay(lastDay) : 'today'}: ${money(windowSpend.toFixed(6))} USD total over ${windowRequests} requests.`}
            />
            <div className="sparkline-foot" aria-hidden="true">
              <span>{firstDay ? shortDay(firstDay) : ''}</span>
              <span>{lastDay ? shortDay(lastDay) : ''}</span>
            </div>
          </>
        )}

        <dl className="kv">
          <div>
            <dt>Last {SPEND_WINDOW_DAYS} days</dt>
            <dd className="mono">{money(windowSpend.toFixed(6))} USD</dd>
          </div>
          <div>
            <dt>Requests, same window</dt>
            <dd className="mono">{windowRequests.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Peak day</dt>
            <dd className="mono">
              {peak && peak.value > 0 ? `${money(peak.value.toFixed(6))} · ${shortDay(peak.day)}` : '—'}
            </dd>
          </div>
          <div>
            <dt>Charged lifetime</dt>
            <dd className="mono">{usage.data?.totals.chargedUsd ?? '0.000000'} USD</dd>
          </div>
        </dl>
      </Card>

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
