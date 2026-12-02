import { useState } from 'react';
import { api, errorMessage, timestamp } from '../api';
import {
  Badge,
  Card,
  EmptyState,
  ErrorBox,
  Loading,
  PageHeader,
  TableWrap,
} from '../components/ui';
import { useApi } from '../hooks/useApi';
import type { ApiKeyRecord } from '../types';

export function KeysPage() {
  const keys = useApi<{ data: ApiKeyRecord[] }>('/console/keys');
  const [name, setName] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const rows = keys.data?.data ?? [];
  const active = rows.filter((key) => !key.revokedAt).length;

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const created = await api<{ id: string; secret: string }>('/console/keys', {
        method: 'POST',
        body: JSON.stringify({ name: name || 'default' }),
      });
      setSecret(created.secret);
      setName('');
      keys.reload();
    } catch (cause) {
      setFormError(errorMessage(cause, 'Could not create the key'));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (key: ApiKeyRecord) => {
    if (!window.confirm(`Revoke "${key.name}"? Requests using it start failing immediately.`)) return;
    setFormError(null);
    try {
      await api(`/console/keys/${key.id}`, { method: 'DELETE' });
    } catch (cause) {
      setFormError(errorMessage(cause, 'Could not revoke the key'));
    }
    keys.reload();
  };

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Credentials"
        title="API keys"
        description="Keys authenticate the OpenAI-compatible endpoints. The secret is shown once; we only keep a hash and a display prefix."
        actions={
          <span className="muted small" aria-live="polite">
            {active} active {active === 1 ? 'key' : 'keys'}
          </span>
        }
      />

      {secret && (
        <div className="callout" role="status">
          <strong>Copy this key now — it is never shown again.</strong>
          <div className="snippet">
            <pre tabIndex={0}>{secret}</pre>
            <button type="button" className="ghost small" onClick={() => setSecret(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {formError && <ErrorBox message={formError} />}
      {keys.error && <ErrorBox message={keys.error} onRetry={keys.reload} />}

      <Card
        title="Your keys"
        description="Revoked keys stay listed for audit, but cannot authenticate."
      >
        <form className="inline wrap" onSubmit={create}>
          <label className="field-inline">
            New key name
            <input
              value={name}
              maxLength={64}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. local-dev"
              autoComplete="off"
            />
          </label>
          <button className="primary" type="submit" disabled={busy}>
            {busy ? 'Creating…' : 'Create key'}
          </button>
        </form>

        {keys.loading && rows.length === 0 ? (
          <Loading label="Loading keys…" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No API keys yet"
            hint="Create a key above, then send it as Authorization: Bearer <key>."
            action={
              <a className="link" href="#/models">
                See the request examples
              </a>
            }
          />
        ) : (
          <TableWrap>
            <table>
              <caption className="sr-only">API keys for this account</caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Prefix</th>
                  <th scope="col">Scopes</th>
                  <th scope="col">Created</th>
                  <th scope="col">Last used</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((key) => (
                  <tr key={key.id} className={key.revokedAt ? 'dim' : undefined}>
                    <td>
                      {key.name}
                      {key.revokedAt && (
                        <span className="row-badge">
                          <Badge tone="bad">revoked</Badge>
                        </span>
                      )}
                    </td>
                    <td className="mono">{key.prefix}...</td>
                    <td className="muted">{key.scopes.join(', ') || '—'}</td>
                    <td className="muted">{timestamp(key.createdAt)}</td>
                    <td className="muted">{timestamp(key.lastUsedAt)}</td>
                    <td className="right">
                      {!key.revokedAt && (
                        <button type="button" className="ghost" onClick={() => void revoke(key)}>
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>

      <Card title="Handling keys" description="Two rules keep a leaked key from costing you credit.">
        <ul className="notes">
          <li>Load keys from an environment variable or secret manager, never from a repository.</li>
          <li>Use one key per environment so you can revoke a single surface without a redeploy.</li>
        </ul>
      </Card>
    </div>
  );
}
