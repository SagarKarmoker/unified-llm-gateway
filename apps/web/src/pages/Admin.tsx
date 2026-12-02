import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';

interface Overview {
  users: number;
  requests: number;
  chargedMicro: string;
  openHolds: number;
  enabledProviders: number;
}

interface Settings {
  marginBps: number;
  rateLimitBurst: number;
  rateLimitPerMinute: number;
  rateLimitIpBurst: number;
  rateLimitIpPerMinute: number;
  minTopupMicro: string;
}

interface Readiness {
  status: 'ready' | 'degraded';
  checks: Record<string, boolean | string | number>;
}

interface Provider {
  id: string;
  name: string;
  adapter: string;
  baseUrl: string | null;
  credentialsEnv: string | null;
  enabled: boolean;
  priority: number;
}

interface Model {
  id: string;
  enabled: boolean;
  contextWindow: number | null;
  routes: { providerId: string; providerModel: string; priority: number; enabled: boolean }[];
}

interface PricingRule {
  id: string;
  modelId: string;
  marginBps: number;
  costPromptMicroPer1k: string;
  costCompletionMicroPer1k: string;
  effectiveFrom: string;
}

export function AdminPage({ onRefreshSession }: { onRefreshSession: () => Promise<void> }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [reconciliation, setReconciliation] = useState<unknown>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [providerForm, setProviderForm] = useState({
    id: '',
    name: '',
    adapter: 'openai',
    baseUrl: '',
    credentialsEnv: '',
    priority: '100',
  });
  const [routeForm, setRouteForm] = useState({ alias: '', providerId: '', providerModel: '' });
  const [modelForm, setModelForm] = useState({ id: '', contextWindow: '' });
  const [pricingModel, setPricingModel] = useState('');
  const [pricingRules, setPricingRules] = useState<PricingRule[]>([]);
  const [pricingForm, setPricingForm] = useState({
    marginBps: '1000',
    costPromptMicroPer1k: '0',
    costCompletionMicroPer1k: '0',
  });

  const load = useCallback(async () => {
    try {
      const [o, s, p, m] = await Promise.all([
        api<Overview>('/admin/overview'),
        api<Settings>('/admin/settings'),
        api<{ data: Provider[] }>('/admin/providers'),
        api<{ data: Model[] }>('/admin/models'),
      ]);
      setOverview(o);
      setSettings(s);
      setProviders(p.data);
      setModels(m.data);
      api<Readiness>('/readyz')
        .then(setReadiness)
        .catch(() => setReadiness(null));
    } catch (cause) {
      setError((cause as { message?: string }).message ?? 'Failed to load admin data');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveSettings = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!settings) return;
    setError(null);
    setNotice(null);
    try {
      setSettings(await api<Settings>('/admin/settings', { method: 'PUT', body: JSON.stringify(settings) }));
      setNotice('Settings saved. Rate limits apply within 15 seconds.');
    } catch (cause) {
      setError((cause as { message?: string }).message ?? 'Save failed');
    }
  };

  const createProvider = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await api('/admin/providers', {
        method: 'POST',
        body: JSON.stringify({
          id: providerForm.id,
          name: providerForm.name,
          adapter: providerForm.adapter,
          priority: Number(providerForm.priority),
          ...(providerForm.baseUrl ? { baseUrl: providerForm.baseUrl } : {}),
          ...(providerForm.credentialsEnv ? { credentialsEnv: providerForm.credentialsEnv } : {}),
        }),
      });
      setProviderForm({ id: '', name: '', adapter: 'openai', baseUrl: '', credentialsEnv: '', priority: '100' });
      await load();
    } catch (cause) {
      setError((cause as { message?: string }).message ?? 'Provider not created');
    }
  };

  const toggleProvider = async (provider: Provider) => {
    await api(`/admin/providers/${provider.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: !provider.enabled }),
    }).catch(() => undefined);
    await reloadRegistry();
  };

  const reloadRegistry = async () => {
    try {
      const result = await api<{ providers: number; models: number }>('/admin/registry/reload', {
        method: 'POST',
      });
      setNotice(`Routing reloaded: ${result.providers} providers, ${result.models} models.`);
      await load();
    } catch (cause) {
      setError((cause as { message?: string }).message ?? 'Reload failed');
    }
  };

  const addRoute = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await api(`/admin/models/${encodeURIComponent(routeForm.alias)}/routes`, {
        method: 'POST',
        body: JSON.stringify({
          providerId: routeForm.providerId,
          providerModel: routeForm.providerModel,
        }),
      });
      setRouteForm({ alias: '', providerId: '', providerModel: '' });
      await reloadRegistry();
    } catch (cause) {
      setError((cause as { message?: string }).message ?? 'Route not added');
    }
  };

  const createModel = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await api('/admin/models', {
        method: 'POST',
        body: JSON.stringify({
          id: modelForm.id,
          ...(modelForm.contextWindow ? { contextWindow: Number(modelForm.contextWindow) } : {}),
        }),
      });
      setModelForm({ id: '', contextWindow: '' });
      await load();
    } catch (cause) {
      setError((cause as { message?: string }).message ?? 'Model not created');
    }
  };

  const loadPricing = useCallback(async (modelId: string) => {
    setPricingModel(modelId);
    if (!modelId) {
      setPricingRules([]);
      return;
    }
    try {
      const response = await api<{ data: PricingRule[] }>(
        `/admin/models/${encodeURIComponent(modelId)}/pricing`,
      );
      setPricingRules(response.data);
    } catch (cause) {
      setError((cause as { message?: string }).message ?? 'Pricing not loaded');
    }
  }, []);

  const addPricing = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await api('/admin/pricing', {
        method: 'POST',
        body: JSON.stringify({
          modelId: pricingModel,
          marginBps: Number(pricingForm.marginBps),
          costPromptMicroPer1k: pricingForm.costPromptMicroPer1k,
          costCompletionMicroPer1k: pricingForm.costCompletionMicroPer1k,
        }),
      });
      await loadPricing(pricingModel);
    } catch (cause) {
      setError((cause as { message?: string }).message ?? 'Pricing rule not added');
    }
  };

  const runReconciliation = async (scope: 'internal' | 'provider') => {
    setError(null);
    try {
      const path = scope === 'internal' ? '/admin/reconciliation' : '/admin/reconciliation/provider';
      setReconciliation(await api(path));
    } catch (cause) {
      setError((cause as { message?: string }).message ?? 'Reconciliation failed');
    }
  };

  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <h2>Admin</h2>
          <p className="muted">Platform settings, provider catalog and reconciliation.</p>
        </div>
        <div className="inline">
          {readiness && (
            <span className={`badge ${readiness.status === 'ready' ? 'badge-good' : 'badge-bad'}`}>
              {readiness.status}
            </span>
          )}
          {readiness && (
            <span className="muted small">
              db {String(readiness.checks.databaseReachable ?? '?')} · redis{' '}
              {String(readiness.checks.redisReachable ?? '?')} · providers{' '}
              {String(readiness.checks.providers ?? '?')}
            </span>
          )}
          <button className="ghost" onClick={() => void reloadRegistry()}>
            Reload routing
          </button>
        </div>
      </header>

      {error && <div className="error">{error}</div>}
      {notice && <div className="callout">{notice}</div>}

      <section className="grid">
        {[
          ['Users', overview?.users ?? '—'],
          ['Requests', overview?.requests ?? '—'],
          ['Charged (micro)', overview?.chargedMicro ?? '—'],
          ['Open holds', overview?.openHolds ?? '—'],
          ['Enabled providers', overview?.enabledProviders ?? '—'],
        ].map(([label, value]) => (
          <div className="stat-card" key={String(label)}>
            <span className="muted small">{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </section>

      {settings && (
        <section className="card">
          <div className="card-head">
            <h3>Platform settings</h3>
            <span className="muted small">Applies without a restart (15 s cache).</span>
          </div>
          <form className="grid form-grid" onSubmit={saveSettings}>
            <label>
              Margin (bps)
              <input
                type="number"
                min={0}
                max={10000}
                value={settings.marginBps}
                onChange={(event) => setSettings({ ...settings, marginBps: Number(event.target.value) })}
              />
            </label>
            <label>
              Burst per key
              <input
                type="number"
                min={1}
                value={settings.rateLimitBurst}
                onChange={(event) => setSettings({ ...settings, rateLimitBurst: Number(event.target.value) })}
              />
            </label>
            <label>
              Requests / minute
              <input
                type="number"
                min={1}
                value={settings.rateLimitPerMinute}
                onChange={(event) =>
                  setSettings({ ...settings, rateLimitPerMinute: Number(event.target.value) })
                }
              />
            </label>
            <label>
              IP burst
              <input
                type="number"
                min={1}
                value={settings.rateLimitIpBurst}
                onChange={(event) =>
                  setSettings({ ...settings, rateLimitIpBurst: Number(event.target.value) })
                }
              />
            </label>
            <label>
              IP requests / minute
              <input
                type="number"
                min={1}
                value={settings.rateLimitIpPerMinute}
                onChange={(event) =>
                  setSettings({ ...settings, rateLimitIpPerMinute: Number(event.target.value) })
                }
              />
            </label>
            <label>
              Min top-up (micro-USD)
              <input
                value={settings.minTopupMicro}
                onChange={(event) => setSettings({ ...settings, minTopupMicro: event.target.value })}
              />
            </label>
            <button className="primary" type="submit">
              Save settings
            </button>
          </form>
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <h3>Providers</h3>
        </div>
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Adapter</th>
              <th>Base URL</th>
              <th>Credential env</th>
              <th>Priority</th>
              <th>State</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {providers.map((provider) => (
              <tr key={provider.id}>
                <td>{provider.id}</td>
                <td>{provider.adapter}</td>
                <td className="muted">{provider.baseUrl ?? '—'}</td>
                <td className="muted">{provider.credentialsEnv ?? '—'}</td>
                <td>{provider.priority}</td>
                <td>{provider.enabled ? 'enabled' : 'disabled'}</td>
                <td>
                  <button className="ghost" onClick={() => void toggleProvider(provider)}>
                    {provider.enabled ? 'Disable' : 'Enable'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <form className="inline wrap" onSubmit={createProvider}>
          <input
            placeholder="id (e.g. openai)"
            value={providerForm.id}
            onChange={(event) => setProviderForm({ ...providerForm, id: event.target.value })}
            required
          />
          <input
            placeholder="name"
            value={providerForm.name}
            onChange={(event) => setProviderForm({ ...providerForm, name: event.target.value })}
            required
          />
          <select
            value={providerForm.adapter}
            onChange={(event) => setProviderForm({ ...providerForm, adapter: event.target.value })}
          >
            <option value="openai">openai</option>
            <option value="openai-compatible">openai-compatible</option>
            <option value="mock">mock</option>
          </select>
          <input
            placeholder="base url (https://api.openai.com/v1)"
            value={providerForm.baseUrl}
            onChange={(event) => setProviderForm({ ...providerForm, baseUrl: event.target.value })}
          />
          <input
            placeholder="credential env (OPENAI_API_KEY)"
            value={providerForm.credentialsEnv}
            onChange={(event) => setProviderForm({ ...providerForm, credentialsEnv: event.target.value })}
          />
          <input
            type="number"
            value={providerForm.priority}
            onChange={(event) => setProviderForm({ ...providerForm, priority: event.target.value })}
          />
          <button className="primary" type="submit">
            Add provider
          </button>
        </form>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Models & routes</h3>
        </div>
        <table>
          <thead>
            <tr>
              <th>Alias</th>
              <th>Enabled</th>
              <th>Routes</th>
            </tr>
          </thead>
          <tbody>
            {models.map((model) => (
              <tr key={model.id}>
                <td>{model.id}</td>
                <td>{model.enabled ? 'yes' : 'no'}</td>
                <td className="muted">
                  {model.routes.length === 0
                    ? 'no routes'
                    : model.routes
                        .map((route) => `${route.providerId}→${route.providerModel} (${route.priority})`)
                        .join(', ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <form className="inline wrap" onSubmit={createModel}>
          <input
            placeholder="new alias (e.g. openai/gpt-4o-mini)"
            value={modelForm.id}
            onChange={(event) => setModelForm({ ...modelForm, id: event.target.value })}
            required
          />
          <input
            placeholder="context window (optional)"
            type="number"
            min={1}
            value={modelForm.contextWindow}
            onChange={(event) => setModelForm({ ...modelForm, contextWindow: event.target.value })}
          />
          <button className="primary" type="submit">
            Add model
          </button>
        </form>
        <form className="inline wrap" onSubmit={addRoute}>
          <input
            placeholder="alias (e.g. openai/gpt-4o-mini)"
            value={routeForm.alias}
            onChange={(event) => setRouteForm({ ...routeForm, alias: event.target.value })}
            required
          />
          <input
            placeholder="provider id"
            value={routeForm.providerId}
            onChange={(event) => setRouteForm({ ...routeForm, providerId: event.target.value })}
            required
          />
          <input
            placeholder="upstream model"
            value={routeForm.providerModel}
            onChange={(event) => setRouteForm({ ...routeForm, providerModel: event.target.value })}
            required
          />
          <button className="primary" type="submit">
            Add route
          </button>
        </form>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Pricing</h3>
          <span className="muted small">Append-only; the newest rule wins for billing.</span>
        </div>
        <div className="inline wrap">
          <select value={pricingModel} onChange={(event) => void loadPricing(event.target.value)}>
            <option value="">Select a model…</option>
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.id}
              </option>
            ))}
          </select>
        </div>
        {pricingModel && (
          <>
            <table>
              <thead>
                <tr>
                  <th>Effective from</th>
                  <th>Margin (bps)</th>
                  <th>Prompt / 1k</th>
                  <th>Completion / 1k</th>
                </tr>
              </thead>
              <tbody>
                {pricingRules.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted">
                      No rules yet — an adapter-priced model returns 503 until one exists.
                    </td>
                  </tr>
                )}
                {pricingRules.map((rule) => (
                  <tr key={rule.id}>
                    <td className="muted">{new Date(rule.effectiveFrom).toLocaleString()}</td>
                    <td>{rule.marginBps}</td>
                    <td>{rule.costPromptMicroPer1k}</td>
                    <td>{rule.costCompletionMicroPer1k}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <form className="inline wrap" onSubmit={addPricing}>
              <label>
                Margin (bps)
                <input
                  type="number"
                  min={0}
                  max={10000}
                  value={pricingForm.marginBps}
                  onChange={(event) => setPricingForm({ ...pricingForm, marginBps: event.target.value })}
                />
              </label>
              <label>
                Prompt micro / 1k
                <input
                  value={pricingForm.costPromptMicroPer1k}
                  onChange={(event) =>
                    setPricingForm({ ...pricingForm, costPromptMicroPer1k: event.target.value })
                  }
                />
              </label>
              <label>
                Completion micro / 1k
                <input
                  value={pricingForm.costCompletionMicroPer1k}
                  onChange={(event) =>
                    setPricingForm({ ...pricingForm, costCompletionMicroPer1k: event.target.value })
                  }
                />
              </label>
              <button className="primary" type="submit">
                Append rule
              </button>
            </form>
          </>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Reconciliation</h3>
          <div className="inline">
            <button className="ghost" onClick={() => void runReconciliation('internal')}>
              Internal
            </button>
            <button className="ghost" onClick={() => void runReconciliation('provider')}>
              Provider
            </button>
          </div>
        </div>
        <pre className="json">{reconciliation ? JSON.stringify(reconciliation, null, 2) : 'Not run yet.'}</pre>
      </section>
    </div>
  );
}
