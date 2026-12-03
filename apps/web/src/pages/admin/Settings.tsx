import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { Badge, Card, ErrorBox, Loading, PageHeader } from '../../components/ui';
import { useApi } from '../../hooks/useApi';

interface Settings {
  marginBps: number;
  rateLimitBurst: number;
  rateLimitPerMinute: number;
  rateLimitIpBurst: number;
  rateLimitIpPerMinute: number;
  rateLimitAdminBurst: number;
  rateLimitAdminPerMinute: number;
  rateLimitIpnBurst: number;
  rateLimitIpnPerMinute: number;
  ipnMaxAgeSeconds: number;
  minTopupMicro: string;
}

interface Readiness {
  status: 'ready' | 'degraded';
  checks: Record<string, boolean | string | number>;
}

export function AdminSettingsPage() {
  const settingsState = useApi<Settings>('/admin/settings');
  const readiness = useApi<Readiness>('/readyz');
  const [draft, setDraft] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const current = draft ?? settingsState.data;
  const update = (patch: Partial<Settings>) => {
    if (!current) return;
    setDraft({ ...current, ...patch });
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!current) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await api<Settings>('/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(current),
      });
      setDraft(saved);
      setNotice('Settings saved. Rate limits apply within 15 seconds.');
    } catch (cause) {
      setError(errorMessage(cause, 'Save failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Admin"
        title="Platform settings"
        description="Margin, rate limits, the payment replay window and the minimum top-up. Changes apply without a restart (15 s cache)."
        actions={
          readiness.data && (
            <Badge tone={readiness.data.status === 'ready' ? 'good' : 'bad'}>
              {readiness.data.status}
            </Badge>
          )
        }
      />

      {error && <ErrorBox message={error} />}
      {notice && (
        <div className="callout" role="status">
          {notice}
        </div>
      )}

      <Card
        title="Readiness"
        description="What the platform can reach right now. Degraded means a dependency is down but the API still answers."
        actions={
          <button type="button" className="ghost" onClick={readiness.reload} disabled={readiness.loading}>
            {readiness.loading ? 'Checking…' : 'Re-check'}
          </button>
        }
      >
        {readiness.error ? (
          <ErrorBox message={readiness.error} onRetry={readiness.reload} />
        ) : !readiness.data ? (
          <Loading label="Checking dependencies…" />
        ) : (
          <ul className="checks">
            {Object.entries(readiness.data.checks).map(([name, value]) => (
              <li key={name}>
                <span className="mono">{name}</span>
                <Badge tone={value === true ? 'good' : value === false ? 'bad' : 'neutral'}>
                  {String(value)}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Limits & margin" description="Numeric fields are validated server-side; invalid values are rejected whole.">
        {settingsState.error && <ErrorBox message={settingsState.error} onRetry={settingsState.reload} />}
        {!current ? (
          <Loading label="Loading settings…" />
        ) : (
          <form className="grid form-grid" onSubmit={save}>
            <label>
              Margin (bps)
              <input
                type="number"
                min={0}
                max={10000}
                value={current.marginBps}
                onChange={(event) => update({ marginBps: Number(event.target.value) })}
              />
            </label>
            <label>
              Burst per key
              <input
                type="number"
                min={1}
                value={current.rateLimitBurst}
                onChange={(event) => update({ rateLimitBurst: Number(event.target.value) })}
              />
            </label>
            <label>
              Requests / minute / key
              <input
                type="number"
                min={1}
                value={current.rateLimitPerMinute}
                onChange={(event) => update({ rateLimitPerMinute: Number(event.target.value) })}
              />
            </label>
            <label>
              IP burst
              <input
                type="number"
                min={1}
                value={current.rateLimitIpBurst}
                onChange={(event) => update({ rateLimitIpBurst: Number(event.target.value) })}
              />
            </label>
            <label>
              Requests / minute / IP
              <input
                type="number"
                min={1}
                value={current.rateLimitIpPerMinute}
                onChange={(event) => update({ rateLimitIpPerMinute: Number(event.target.value) })}
              />
            </label>
            <label>
              Admin burst
              <input
                type="number"
                min={1}
                value={current.rateLimitAdminBurst}
                onChange={(event) => update({ rateLimitAdminBurst: Number(event.target.value) })}
              />
            </label>
            <label>
              Admin requests / minute
              <input
                type="number"
                min={1}
                value={current.rateLimitAdminPerMinute}
                onChange={(event) => update({ rateLimitAdminPerMinute: Number(event.target.value) })}
              />
            </label>
            <label>
              Payment IPN burst
              <input
                type="number"
                min={1}
                value={current.rateLimitIpnBurst}
                onChange={(event) => update({ rateLimitIpnBurst: Number(event.target.value) })}
              />
            </label>
            <label>
              Payment IPN / minute
              <input
                type="number"
                min={1}
                value={current.rateLimitIpnPerMinute}
                onChange={(event) => update({ rateLimitIpnPerMinute: Number(event.target.value) })}
              />
            </label>
            <label>
              IPN replay window (seconds, 0 = off)
              <input
                type="number"
                min={0}
                value={current.ipnMaxAgeSeconds}
                onChange={(event) => update({ ipnMaxAgeSeconds: Number(event.target.value) })}
              />
            </label>
            <label>
              Minimum top-up (micro-USD)
              <input
                value={current.minTopupMicro}
                onChange={(event) => update({ minTopupMicro: event.target.value })}
                inputMode="numeric"
              />
            </label>
            <button className="primary" type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save settings'}
            </button>
          </form>
        )}
      </Card>
    </div>
  );
}
