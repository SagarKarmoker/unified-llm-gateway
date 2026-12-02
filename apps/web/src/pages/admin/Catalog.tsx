import { useCallback, useState } from 'react';
import { api, errorMessage, timestamp } from '../../api';
import {
  Badge,
  Card,
  EmptyState,
  ErrorBox,
  Loading,
  PageHeader,
  TableWrap,
} from '../../components/ui';
import { useApi } from '../../hooks/useApi';
import type { ModelRecord, PricingRule } from '../../types';

export function AdminCatalogPage() {
  const modelsState = useApi<{ data: ModelRecord[] }>('/admin/models');
  const [modelForm, setModelForm] = useState({ id: '', contextWindow: '' });
  const [routeForm, setRouteForm] = useState({ alias: '', providerId: '', providerModel: '' });
  const [pricingModel, setPricingModel] = useState('');
  const [pricingRules, setPricingRules] = useState<PricingRule[]>([]);
  const [pricingLoading, setPricingLoading] = useState(false);
  const [pricingForm, setPricingForm] = useState({
    marginBps: '1000',
    costPromptMicroPer1k: '0',
    costCompletionMicroPer1k: '0',
  });
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const models = modelsState.data?.data ?? [];

  const reloadRouting = async () => {
    const result = await api<{ providers: number; models: number }>('/admin/registry/reload', {
      method: 'POST',
    });
    setNotice(`Routing reloaded: ${result.providers} providers, ${result.models} aliases.`);
  };

  const createModel = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api('/admin/models', {
        method: 'POST',
        body: JSON.stringify({
          id: modelForm.id,
          ...(modelForm.contextWindow ? { contextWindow: Number(modelForm.contextWindow) } : {}),
        }),
      });
      setModelForm({ id: '', contextWindow: '' });
      modelsState.reload();
      setNotice(`Alias "${modelForm.id}" created. Add a route before it can serve traffic.`);
    } catch (cause) {
      setError(errorMessage(cause, 'Model not created'));
    }
  };

  const addRoute = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api(`/admin/models/${encodeURIComponent(routeForm.alias)}/routes`, {
        method: 'POST',
        body: JSON.stringify({
          providerId: routeForm.providerId,
          providerModel: routeForm.providerModel,
        }),
      });
      setRouteForm({ alias: '', providerId: '', providerModel: '' });
      modelsState.reload();
      await reloadRouting();
    } catch (cause) {
      setError(errorMessage(cause, 'Route not added'));
    }
  };

  const removeRoute = async (alias: string, providerId: string) => {
    const key = `${alias}:${providerId}`;
    const confirmed = window.confirm(
      `Remove the route ${alias} → ${providerId}?\n\nTraffic fails over to the remaining routes, or returns 403 model_not_allowed if none are left.`,
    );
    if (!confirmed) return;

    setRemoving(key);
    setError(null);
    setNotice(null);
    try {
      await api(
        `/admin/models/${encodeURIComponent(alias)}/routes/${encodeURIComponent(providerId)}`,
        { method: 'DELETE' },
      );
      modelsState.reload();
      await reloadRouting();
      setNotice(`Route ${alias} → ${providerId} removed.`);
    } catch (cause) {
      setError(errorMessage(cause, 'Route not removed'));
    } finally {
      setRemoving(null);
    }
  };

  const loadPricing = useCallback(async (modelId: string) => {
    setPricingModel(modelId);
    setPricingRules([]);
    if (!modelId) return;
    setPricingLoading(true);
    setError(null);
    try {
      const response = await api<{ data: PricingRule[] }>(
        `/admin/models/${encodeURIComponent(modelId)}/pricing`,
      );
      setPricingRules(response.data);
    } catch (cause) {
      setError(errorMessage(cause, 'Pricing not loaded'));
    } finally {
      setPricingLoading(false);
    }
  }, []);

  const addPricing = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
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
      setNotice('Pricing rule appended; the newest rule wins for billing.');
      await loadPricing(pricingModel);
    } catch (cause) {
      setError(errorMessage(cause, 'Pricing rule not added'));
    }
  };

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Admin"
        title="Models & routes"
        description="Aliases are what clients call; routes bind an alias to providers in failover order."
        actions={
          <button
            type="button"
            className="ghost"
            onClick={() => void reloadRouting().catch((cause: unknown) => {
              setError(errorMessage(cause, 'Reload failed'));
            })}
          >
            Reload routing
          </button>
        }
      />

      {error && <ErrorBox message={error} />}
      {notice && (
        <div className="callout" role="status">
          {notice}
        </div>
      )}

      <Card
        title="Aliases"
        description="Lowest route priority is tried first. An alias without routes never serves traffic."
      >
        {modelsState.error && <ErrorBox message={modelsState.error} onRetry={modelsState.reload} />}
        {modelsState.loading && models.length === 0 ? (
          <Loading label="Loading aliases…" />
        ) : models.length === 0 ? (
          <EmptyState
            title="No aliases yet"
            hint="Create an alias, bind it to a provider, then reload routing."
          />
        ) : (
          <TableWrap>
            <table>
              <caption className="sr-only">Model aliases and their routes</caption>
              <thead>
                <tr>
                  <th scope="col">Alias</th>
                  <th scope="col">Enabled</th>
                  <th scope="col" className="num">
                    Context
                  </th>
                  <th scope="col">Routes</th>
                </tr>
              </thead>
              <tbody>
                {models.map((model) => (
                  <tr key={model.id}>
                    <td className="mono">{model.id}</td>
                    <td>
                      <Badge tone={model.enabled ? 'good' : 'neutral'}>
                        {model.enabled ? 'yes' : 'no'}
                      </Badge>
                    </td>
                    <td className="num">{model.contextWindow?.toLocaleString() ?? '—'}</td>
                    <td>
                      {model.routes.length === 0 ? (
                        <span className="muted">no routes — cannot serve traffic</span>
                      ) : (
                        <ul className="route-list">
                          {model.routes.map((route) => (
                            <li key={`${route.providerId}:${route.providerModel}`}>
                              <Badge tone={route.enabled ? 'neutral' : 'warn'}>{route.priority}</Badge>
                              <span className="mono">{route.providerId}</span>
                              <span className="muted">→</span>
                              <span className="mono muted">{route.providerModel}</span>
                              <button
                                type="button"
                                className="ghost small"
                                onClick={() => void removeRoute(model.id, route.providerId)}
                                disabled={removing === `${model.id}:${route.providerId}`}
                                aria-label={`Remove route ${model.id} to ${route.providerId}`}
                              >
                                {removing === `${model.id}:${route.providerId}` ? 'Removing...' : 'Remove'}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}

        <form className="form-grid grid" onSubmit={createModel}>
          <label>
            New alias
            <input
              value={modelForm.id}
              onChange={(event) => setModelForm({ ...modelForm, id: event.target.value })}
              placeholder="openai/gpt-4o-mini"
              required
            />
          </label>
          <label>
            Context window (tokens, optional)
            <input
              type="number"
              min={1}
              value={modelForm.contextWindow}
              onChange={(event) => setModelForm({ ...modelForm, contextWindow: event.target.value })}
            />
          </label>
          <button className="primary" type="submit">
            Add alias
          </button>
        </form>

        <form className="form-grid grid" onSubmit={addRoute}>
          <label>
            Alias
            <input
              value={routeForm.alias}
              onChange={(event) => setRouteForm({ ...routeForm, alias: event.target.value })}
              placeholder="openai/gpt-4o-mini"
              required
            />
          </label>
          <label>
            Provider ID
            <input
              value={routeForm.providerId}
              onChange={(event) => setRouteForm({ ...routeForm, providerId: event.target.value })}
              placeholder="openai"
              required
            />
          </label>
          <label>
            Upstream model
            <input
              value={routeForm.providerModel}
              onChange={(event) => setRouteForm({ ...routeForm, providerModel: event.target.value })}
              placeholder="gpt-4o-mini"
              required
            />
          </label>
          <button className="primary" type="submit">
            Add route
          </button>
        </form>
      </Card>

      <Card
        title="Pricing"
        description="Append-only history. An adapter-priced alias without a rule returns 503 pricing_not_configured instead of serving free traffic."
      >
        <label className="field-inline">
          Model
          <select value={pricingModel} onChange={(event) => void loadPricing(event.target.value)}>
            <option value="">Select a model…</option>
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.id}
              </option>
            ))}
          </select>
        </label>

        {pricingLoading ? (
          <Loading label="Loading pricing…" />
        ) : pricingModel ? (
          <TableWrap>
            <table>
              <caption className="sr-only">Pricing rules, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Effective from</th>
                  <th scope="col" className="num">
                    Margin (bps)
                  </th>
                  <th scope="col" className="num">
                    Prompt / 1k
                  </th>
                  <th scope="col" className="num">
                    Completion / 1k
                  </th>
                </tr>
              </thead>
              <tbody>
                {pricingRules.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted">
                      No rules yet — a model with unknown prices cannot be billed.
                    </td>
                  </tr>
                )}
                {pricingRules.map((rule) => (
                  <tr key={rule.id}>
                    <td className="muted nowrap">{timestamp(rule.effectiveFrom)}</td>
                    <td className="num">{rule.marginBps}</td>
                    <td className="num mono">{rule.costPromptMicroPer1k}</td>
                    <td className="num mono">{rule.costCompletionMicroPer1k}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        ) : (
          <p className="muted small">Pick an alias to see its pricing history.</p>
        )}

        {pricingModel && (
          <form className="form-grid grid" onSubmit={addPricing}>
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
              Prompt micro-USD / 1k
              <input
                value={pricingForm.costPromptMicroPer1k}
                onChange={(event) =>
                  setPricingForm({ ...pricingForm, costPromptMicroPer1k: event.target.value })
                }
                inputMode="numeric"
              />
            </label>
            <label>
              Completion micro-USD / 1k
              <input
                value={pricingForm.costCompletionMicroPer1k}
                onChange={(event) =>
                  setPricingForm({ ...pricingForm, costCompletionMicroPer1k: event.target.value })
                }
                inputMode="numeric"
              />
            </label>
            <button className="primary" type="submit">
              Append rule
            </button>
          </form>
        )}
      </Card>
    </div>
  );
}
