import { useEffect, useState } from 'react';
import { api, errorMessage, timestamp } from '../../api';
import {
  Badge,
  Card,
  EmptyState,
  ErrorBox,
  Loading,
  PageHeader,
  StatCard,
  TableWrap,
} from '../../components/ui';
import { useApi } from '../../hooks/useApi';
import type { ProviderHealthRow, ProviderRecord } from '../../types';

const EMPTY_FORM = {
  id: '',
  name: '',
  adapter: 'openai',
  baseUrl: '',
  credentialsEnv: '',
  priority: '100',
};

export function AdminProvidersPage() {
  const catalog = useApi<{ data: ProviderRecord[] }>('/admin/providers');
  const health = useApi<{ data: ProviderHealthRow[] }>('/admin/providers/health');
  const [form, setForm] = useState(EMPTY_FORM);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const providers = catalog.data?.data ?? [];
  const rows = health.data?.data ?? [];
  const healthy = rows.filter((row) => row.healthy).length;
  const lastChecked = rows[0]?.checkedAt;

  const refreshHealth = () => {
    setNotice(null);
    health.reload();
  };

  // Poll provider health while the tab is visible; the endpoint is cheap and timeout-bounded.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') health.reload();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [health.reload]);

  const reloadRegistry = async () => {
    try {
      const result = await api<{ providers: number; models: number }>('/admin/registry/reload', {
        method: 'POST',
      });
      setNotice(`Routing reloaded: ${result.providers} providers, ${result.models} aliases.`);
      catalog.reload();
      health.reload();
    } catch (cause) {
      setError(errorMessage(cause, 'Registry reload failed'));
    }
  };

  const createProvider = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api('/admin/providers', {
        method: 'POST',
        body: JSON.stringify({
          id: form.id,
          name: form.name,
          adapter: form.adapter,
          priority: Number(form.priority),
          ...(form.baseUrl ? { baseUrl: form.baseUrl } : {}),
          ...(form.credentialsEnv ? { credentialsEnv: form.credentialsEnv } : {}),
        }),
      });
      setForm(EMPTY_FORM);
      catalog.reload();
      health.reload();
      setNotice(`Provider "${form.id}" registered. Reload routing to use it.`);
    } catch (cause) {
      setError(errorMessage(cause, 'Provider not created'));
    }
  };

  const toggleProvider = async (provider: ProviderRecord) => {
    setError(null);
    try {
      await api(`/admin/providers/${encodeURIComponent(provider.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !provider.enabled }),
      });
      await reloadRegistry();
    } catch (cause) {
      setError(errorMessage(cause, 'Provider not updated'));
    }
  };

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Admin"
        title="Providers"
        description="Upstream adapters the router can use. Credentials are referenced by env var name and never stored in the database."
        actions={
          <>
            <button type="button" className="ghost" onClick={() => void reloadRegistry()}>
              Reload routing
            </button>
            <button type="button" className="primary" onClick={refreshHealth} disabled={health.loading}>
              {health.loading ? 'Checking…' : 'Refresh health'}
            </button>
          </>
        }
      />

      {error && <ErrorBox message={error} />}
      {notice && (
        <div className="callout" role="status">
          {notice}
        </div>
      )}

      <section className="grid" aria-label="Health summary">
        <StatCard
          label="Healthy"
          value={health.loading && rows.length === 0 ? '—' : `${healthy}/${rows.length}`}
          hint="One 500 ms probe per provider."
        />
        <StatCard
          label="Catalog"
          value={catalog.loading ? '—' : providers.length}
          hint={`${providers.filter((provider) => provider.enabled).length} enabled`}
        />
        <StatCard label="Models routed" value={rows.reduce((sum, row) => sum + row.models, 0)} />
        <StatCard label="Last check" value={<span className="small">{timestamp(lastChecked ?? null)}</span>} />
      </section>

      <Card
        title="Live health"
        description="A probe that exceeds the deadline is reported unhealthy; the rest of the page is not delayed by it."
        actions={
          <button type="button" className="ghost" onClick={refreshHealth} disabled={health.loading}>
            {health.loading ? 'Probing…' : 'Re-check'}
          </button>
        }
      >
        {health.error && <ErrorBox message={health.error} onRetry={refreshHealth} />}
        {health.loading && rows.length === 0 ? (
          <Loading label="Probing providers…" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No providers registered"
            hint="Add one below; the catalog is empty until then."
          />
        ) : (
          <TableWrap stackMobile>
            <table>
              <caption className="sr-only">Provider health</caption>
              <thead>
                <tr>
                  <th scope="col">Provider</th>
                  <th scope="col" className="num">
                    Models
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col">Checked</th>
                  <th scope="col">Detail</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="mono" data-label="Provider">
                      {row.id}
                    </td>
                    <td className="num" data-label="Models">
                      {row.models}
                    </td>
                    <td data-label="Status">
                      <Badge tone={row.healthy ? 'good' : 'bad'}>
                        {row.healthy ? 'healthy' : 'unhealthy'}
                      </Badge>
                    </td>
                    <td className="muted nowrap" data-label="Checked">
                      {timestamp(row.checkedAt)}
                    </td>
                    <td className="muted" data-label="Detail">
                      {row.detail ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <p className="muted small" aria-live="polite">
          {health.loading
            ? 'Probes in flight…'
            : `${healthy} of ${rows.length} providers answered as healthy.`}
        </p>
      </Card>

      <Card title="Catalog" description="Registration order and priority feed the router's base order.">
        {catalog.error && <ErrorBox message={catalog.error} onRetry={catalog.reload} />}
        {catalog.loading && providers.length === 0 ? (
          <Loading label="Loading providers…" />
        ) : providers.length === 0 ? (
          <EmptyState
            title="No providers yet"
            hint="A mock provider needs no credentials, so it is a safe first entry."
          />
        ) : (
          <TableWrap stackMobile>
            <table>
              <caption className="sr-only">Configured providers</caption>
              <thead>
                <tr>
                  <th scope="col">ID</th>
                  <th scope="col">Name</th>
                  <th scope="col">Adapter</th>
                  <th scope="col">Base URL</th>
                  <th scope="col">Credential env</th>
                  <th scope="col" className="num">
                    Priority
                  </th>
                  <th scope="col">State</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {providers.map((provider) => (
                  <tr key={provider.id}>
                    <td className="mono" data-label="ID">
                      {provider.id}
                    </td>
                    <td data-label="Name">{provider.name}</td>
                    <td className="muted" data-label="Adapter">
                      {provider.adapter}
                    </td>
                    <td className="mono muted" data-label="Base URL">
                      {provider.baseUrl ?? '—'}
                    </td>
                    <td className="mono muted" data-label="Credential env">
                      {provider.credentialsEnv ?? '—'}
                    </td>
                    <td className="num" data-label="Priority">
                      {provider.priority}
                    </td>
                    <td data-label="State">
                      <Badge tone={provider.enabled ? 'good' : 'neutral'}>
                        {provider.enabled ? 'enabled' : 'disabled'}
                      </Badge>
                    </td>
                    <td className="right" data-label="">
                      <button type="button" className="ghost" onClick={() => void toggleProvider(provider)}>
                        {provider.enabled ? 'Disable' : 'Enable'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}

        <form className="form-grid grid" onSubmit={createProvider}>
          <label>
            ID
            <input
              value={form.id}
              onChange={(event) => setForm({ ...form, id: event.target.value })}
              placeholder="openai"
              required
            />
          </label>
          <label>
            Name
            <input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="OpenAI"
              required
            />
          </label>
          <label>
            Adapter
            <select
              value={form.adapter}
              onChange={(event) => setForm({ ...form, adapter: event.target.value })}
            >
              <option value="openai">openai</option>
              <option value="openai-compatible">openai-compatible</option>
              <option value="mock">mock</option>
            </select>
          </label>
          <label>
            Base URL
            <input
              value={form.baseUrl}
              onChange={(event) => setForm({ ...form, baseUrl: event.target.value })}
              placeholder="https://api.openai.com/v1"
            />
          </label>
          <label>
            Credential env
            <input
              value={form.credentialsEnv}
              onChange={(event) => setForm({ ...form, credentialsEnv: event.target.value })}
              placeholder="OPENAI_API_KEY"
            />
          </label>
          <label>
            Priority
            <input
              type="number"
              value={form.priority}
              onChange={(event) => setForm({ ...form, priority: event.target.value })}
            />
          </label>
          <button className="primary" type="submit">
            Add provider
          </button>
        </form>
      </Card>
    </div>
  );
}
