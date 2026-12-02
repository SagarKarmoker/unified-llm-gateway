import { useCallback, useEffect, useState } from 'react';
import { api, microToUsd } from '../api';
import type { Me } from '../App';

interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

interface Usage {
  totals: { requests: number; costUsd: string; chargedUsd: string };
  data: {
    id: string;
    requestId: string;
    model: string;
    provider: string;
    promptTokens: number;
    completionTokens: number;
    chargedUsd: string;
    createdAt: string;
  }[];
}

export function ConsolePage({ me, onRefreshSession }: { me: Me; onRefreshSession: () => Promise<void> }) {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [newKeyName, setNewKeyName] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState('5');
  const [invoice, setInvoice] = useState<{ invoiceUrl?: string; intentId: string; amountMicro: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [keysResponse, usageResponse] = await Promise.all([
        api<{ data: ApiKey[] }>('/console/keys'),
        api<Usage>('/console/usage'),
      ]);
      setKeys(keysResponse.data);
      setUsage(usageResponse);
    } catch (cause) {
      setError((cause as { message?: string }).message ?? 'Failed to load');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createKey = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      const created = await api<{ id: string; secret: string }>('/console/keys', {
        method: 'POST',
        body: JSON.stringify({ name: newKeyName || 'default' }),
      });
      setSecret(created.secret);
      setNewKeyName('');
      await load();
    } catch (cause) {
      setError((cause as { message?: string }).message ?? 'Could not create the key');
    }
  };

  const revoke = async (id: string) => {
    await api(`/console/keys/${id}`, { method: 'DELETE' }).catch(() => undefined);
    await load();
  };

  const topUp = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      const intent = await api<{ intentId: string; invoiceUrl?: string; amountMicro: string }>(
        '/payments/intents',
        { method: 'POST', body: JSON.stringify({ amountUsd: amount }) },
      );
      setInvoice(intent);
      if (intent.invoiceUrl) window.open(intent.invoiceUrl, '_blank', 'noopener');
      await onRefreshSession();
    } catch (cause) {
      setError((cause as { message?: string }).message ?? 'Top-up failed');
    }
  };

  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <h2>Console</h2>
          <p className="muted">Keys, credits and usage for {me.user.email}.</p>
        </div>
        <div className="stat">
          <span className="muted small">Available</span>
          <strong>{Number(me.balance.availableUsd).toFixed(6)} USD</strong>
          <span className="muted small">reserved {microToUsd(me.balance.reservedMicro)}</span>
        </div>
      </header>

      {error && <div className="error">{error}</div>}
      {secret && (
        <div className="callout">
          <strong>Copy your key now — it is shown once.</strong>
          <code>{secret}</code>
          <button className="ghost" onClick={() => setSecret(null)}>
            Dismiss
          </button>
        </div>
      )}

      <section className="card">
        <div className="card-head">
          <h3>API keys</h3>
          <form className="inline" onSubmit={createKey}>
            <input
              placeholder="key name"
              value={newKeyName}
              onChange={(event) => setNewKeyName(event.target.value)}
            />
            <button className="primary" type="submit">
              Create key
            </button>
          </form>
        </div>
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Prefix</th>
              <th>Scopes</th>
              <th>Last used</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {keys.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  No keys yet.
                </td>
              </tr>
            )}
            {keys.map((key) => (
              <tr key={key.id} className={key.revokedAt ? 'dim' : ''}>
                <td>{key.name}</td>
                <td>
                  <code>{key.prefix}…</code>
                </td>
                <td>{key.scopes.join(', ')}</td>
                <td className="muted">{key.lastUsedAt ? new Date(key.lastUsedAt).toLocaleString() : '—'}</td>
                <td>
                  {!key.revokedAt && (
                    <button className="ghost" onClick={() => void revoke(key.id)}>
                      Revoke
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Top up</h3>
          <span className="muted small">Crypto only. All top-ups are final.</span>
        </div>
        <form className="inline" onSubmit={topUp}>
          <input
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            inputMode="decimal"
            pattern="^\d+(\.\d{1,6})?$"
            required
          />
          <span className="muted">USD</span>
          <button className="primary" type="submit">
            Create invoice
          </button>
        </form>
        {invoice && (
          <p className="muted small">
            Intent <code>{invoice.intentId}</code> · {microToUsd(invoice.amountMicro)} USD
            {invoice.invoiceUrl ? ' · invoice opened in a new tab' : ' · no hosted invoice (mock provider)'}
          </p>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h3>Usage</h3>
          <span className="muted small">
            {usage?.totals.requests ?? 0} requests · charged {usage?.totals.chargedUsd ?? '0.000000'} USD
          </span>
        </div>
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Model</th>
              <th>Provider</th>
              <th>Tokens</th>
              <th>Charged</th>
            </tr>
          </thead>
          <tbody>
            {(usage?.data ?? []).length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  No requests yet.
                </td>
              </tr>
            )}
            {(usage?.data ?? []).map((row) => (
              <tr key={row.id}>
                <td className="muted">{new Date(row.createdAt).toLocaleString()}</td>
                <td>{row.model}</td>
                <td>{row.provider}</td>
                <td className="muted">
                  {row.promptTokens} in / {row.completionTokens} out
                </td>
                <td>{row.chargedUsd} USD</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
