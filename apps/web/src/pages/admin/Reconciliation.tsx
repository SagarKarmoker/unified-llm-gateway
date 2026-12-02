import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { Card, EmptyState, ErrorBox, Loading, PageHeader } from '../../components/ui';

type Scope = 'internal' | 'provider';

const PATHS: Record<Scope, string> = {
  internal: '/admin/reconciliation',
  provider: '/admin/reconciliation/provider',
};

export function AdminReconciliationPage() {
  const [scope, setScope] = useState<Scope | null>(null);
  const [result, setResult] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (next: Scope) => {
    setScope(next);
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api(PATHS[next]));
    } catch (cause) {
      setError(errorMessage(cause, 'Reconciliation failed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Admin"
        title="Reconciliation"
        description="Read-only checks. Nothing here moves money; a mismatch means a human should look."
      />

      {error && <ErrorBox message={error} />}

      <section className="grid">
        <Card
          title="Internal consistency"
          description="Matches credited payment events to ledger credits, finds orphan top-ups and stale intents or holds."
          actions={
            <button
              type="button"
              className="primary"
              onClick={() => void run('internal')}
              disabled={loading}
            >
              {loading && scope === 'internal' ? 'Running…' : 'Run internal'}
            </button>
          }
        >
          <p className="muted small">
            Expected: <code>matched: true</code> with zero review items. Anything else is a money-path
            defect.
          </p>
        </Card>

        <Card
          title="Provider comparison"
          description="Compares stored payment events with the payment provider's status and amount."
          actions={
            <button
              type="button"
              className="primary"
              onClick={() => void run('provider')}
              disabled={loading}
            >
              {loading && scope === 'provider' ? 'Running…' : 'Run provider'}
            </button>
          }
        >
          <p className="muted small">
            Needs a paid payment id to be conclusive; lookups that fail upstream are reported, not
            silently retried.
          </p>
        </Card>
      </section>

      <Card
        title={scope === 'provider' ? 'Provider result' : 'Internal result'}
        description="Raw JSON, as returned by the endpoint."
      >
        {loading ? (
          <Loading label="Running checks…" />
        ) : result ? (
          <pre className="json" tabIndex={0}>
            {JSON.stringify(result, null, 2)}
          </pre>
        ) : (
          <EmptyState
            title="No run in this session"
            hint="Pick a check above. Results are not cached, so each run reflects the current database."
          />
        )}
      </Card>
    </div>
  );
}
