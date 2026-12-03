import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorMessage, microToUsd, timestamp } from '../../api';
import { Badge, Card, ErrorBox, Loading, PageHeader } from '../../components/ui';

interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: 'user' | 'admin';
  disabled: boolean;
  disabledReason: string | null;
  disabledAt: string | null;
  createdAt: string;
  balance: { availableMicro: string; reservedMicro: string };
  activeKeys: number;
  requests: number;
  chargedMicro: string;
  lastSeenAt: string | null;
}

interface UserDetail {
  user: AdminUser;
  sessions: { id: string; ipAddress: string | null; userAgent: string | null; createdAt: string; expiresAt: string }[];
  keys: { id: string; name: string; prefix: string; scopes: string[]; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }[];
  usage: { requestId: string; model: string; provider: string; promptTokens: number; completionTokens: number; priceMicro: string; createdAt: string }[];
}

interface LedgerView {
  balance: { availableMicro: string; reservedMicro: string };
  entries: { id: string; kind: string; amountMicro: string; ref: string; createdAt: string }[];
}

const PAGE_SIZE = 25;

export function AdminUsersPage() {
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');
  const [offset, setOffset] = useState(0);
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [ledger, setLedger] = useState<LedgerView | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [adjustUsd, setAdjustUsd] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  useEffect(() => {
    const handle = setTimeout(() => {
      setOffset(0);
      setTerm(query.trim());
    }, 300);
    return () => clearTimeout(handle);
  }, [query]);

  const loadUsers = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (term) params.set('query', term);
      const result = await api<{ data: AdminUser[]; total: number }>(`/admin/users?${params}`);
      setUsers(result.data);
      setTotal(result.total);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not load users'));
    } finally {
      setBusy(false);
    }
  }, [offset, term]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const loadDetail = useCallback(async (userId: string) => {
    setDetailError(null);
    try {
      const [userDetail, ledgerView] = await Promise.all([
        api<UserDetail>(`/admin/users/${userId}`),
        api<LedgerView>(`/admin/users/${userId}/ledger`),
      ]);
      setDetail(userDetail);
      setLedger(ledgerView);
    } catch (cause) {
      setDetailError(errorMessage(cause, 'Could not load that user'));
    }
  }, []);

  const openUser = (userId: string) => {
    setSelectedId(userId);
    setDetail(null);
    setLedger(null);
    setNotice(null);
    setReason('');
    setAdjustUsd('');
    setAdjustReason('');
    void loadDetail(userId);
  };

  const refreshAll = async () => {
    await loadUsers();
    if (selectedId) await loadDetail(selectedId);
  };

  const mutate = async (label: string, action: () => Promise<unknown>, success: string) => {
    setActionBusy(label);
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(success);
      await refreshAll();
    } catch (cause) {
      setError(errorMessage(cause, 'The action failed'));
    } finally {
      setActionBusy(null);
    }
  };

  const setRole = (user: AdminUser, role: 'user' | 'admin') =>
    mutate(
      `role-${role}`,
      () => api(`/admin/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ role }) }),
      role === 'admin' ? 'Promoted to admin.' : 'Admin role removed.',
    );

  const setDisabled = (user: AdminUser, disabled: boolean) =>
    mutate(
      `access-${disabled}`,
      () =>
        api(`/admin/users/${user.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ disabled, reason: reason.trim() || undefined }),
        }),
      disabled ? 'Access disabled. Keys and sessions are blocked.' : 'Access restored.',
    );

  const revokeSessions = (user: AdminUser) =>
    mutate(
      'sessions',
      () => api(`/admin/users/${user.id}/sessions/revoke`, { method: 'POST' }),
      'Sessions revoked.',
    );

  const adjust = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedId) return;
    const usd = Number(adjustUsd);
    if (!Number.isFinite(usd) || usd === 0) {
      setDetailError('Enter a non-zero USD amount (negative to debit).');
      return;
    }
    const micro = Math.round(usd * 1_000_000);
    await mutate(
      'adjust',
      () =>
        api(`/admin/users/${selectedId}/adjustments`, {
          method: 'POST',
          body: JSON.stringify({
            amountMicro: String(micro),
            reason: adjustReason.trim() || 'admin adjustment',
          }),
        }),
      'Balance adjusted.',
    );
    setAdjustUsd('');
    setAdjustReason('');
  };

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.floor(offset / PAGE_SIZE) + 1;
  const selected = detail?.user ?? users?.find((user) => user.id === selectedId) ?? null;

  const rows = useMemo(() => users ?? [], [users]);

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Admin"
        title="Users"
        description="Platform accounts, access state and activity. Disabling blocks console and API-key access immediately and evicts cached key verifications; keys and sessions are kept so access can be restored."
        actions={
          <Badge tone="neutral">
            {total} {total === 1 ? 'account' : 'accounts'}
          </Badge>
        }
      />

      {error && <ErrorBox message={error} onRetry={() => void refreshAll()} />}
      {notice && (
        <div className="callout" role="status">
          {notice}
        </div>
      )}

      <Card
        title="Directory"
        description="Search by name or email. Balances come from the ledger, not from a cached counter."
        actions={
          <>
            <input
              className="search admin-user-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search name or email..."
              aria-label="Search users"
            />
            <button type="button" className="ghost small" onClick={() => void loadUsers()} disabled={busy}>
              {busy ? 'Refreshing...' : 'Refresh'}
            </button>
          </>
        }
      >
        {!users && <Loading label="Loading users..." />}
        {users && rows.length === 0 && (
          <p className="muted small">No accounts match “{term}”.</p>
        )}
        {rows.length > 0 && (
          <>
            <div className="table-wrap stack-mobile">
              <table className="admin-users">
                <caption className="sr-only">Platform users with role, status, balance and activity</caption>
                <thead>
                  <tr>
                    <th scope="col">Account</th>
                    <th scope="col">Role</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="num">Balance</th>
                    <th scope="col" className="num">Requests</th>
                    <th scope="col" className="num">Keys</th>
                    <th scope="col">Last seen</th>
                    <th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((user) => (
                    <tr key={user.id} className={user.id === selectedId ? 'selected-row' : undefined}>
                      <td data-label="Account">
                        <strong className="cell-title">{user.name || '—'}</strong>
                        <span className="muted small block">{user.email}</span>
                      </td>
                      <td data-label="Role">
                        <Badge tone={user.role === 'admin' ? 'good' : 'neutral'}>{user.role}</Badge>
                      </td>
                      <td data-label="Status">
                        <Badge tone={user.disabled ? 'bad' : 'neutral'}>
                          {user.disabled ? 'disabled' : 'active'}
                        </Badge>
                      </td>
                      <td className="num mono" data-label="Balance">
                        {microToUsd(user.balance.availableMicro)}
                      </td>
                      <td className="num" data-label="Requests">{user.requests}</td>
                      <td className="num" data-label="Keys">{user.activeKeys}</td>
                      <td className="muted small" data-label="Last seen">
                        {user.lastSeenAt ? timestamp(user.lastSeenAt) : '—'}
                      </td>
                      <td className="right" data-label="">
                        <button type="button" className="ghost small" onClick={() => openUser(user.id)}>
                          Manage
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pager">
              <button
                type="button"
                className="ghost small"
                disabled={offset === 0 || busy}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >
                Previous
              </button>
              <span className="muted small">
                Page {page} of {pages}
              </span>
              <button
                type="button"
                className="ghost small"
                disabled={offset + PAGE_SIZE >= total || busy}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                Next
              </button>
            </div>
          </>
        )}
      </Card>

      {selectedId && (
        <Card
          title={selected ? selected.email : 'User detail'}
          description="Access changes are audited. API keys are preserved when access is disabled."
          actions={
            <button type="button" className="ghost small" onClick={() => setSelectedId(null)}>
              Close
            </button>
          }
        >
          {detailError && (
            <ErrorBox message={detailError} onRetry={() => void loadDetail(selectedId)} />
          )}
          {!detail && !detailError && <Loading label="Loading account..." />}
          {detail && selected && (
            <div className="user-detail">
              <div className="user-facts">
                <div>
                  <span className="muted small">Name</span>
                  <strong>{selected.name || '—'}</strong>
                </div>
                <div>
                  <span className="muted small">Role</span>
                  <strong>{selected.role}</strong>
                </div>
                <div>
                  <span className="muted small">Status</span>
                  <strong>{selected.disabled ? 'disabled' : 'active'}</strong>
                </div>
                <div>
                  <span className="muted small">Balance</span>
                  <strong className="mono">{microToUsd(selected.balance.availableMicro)} USD</strong>
                </div>
                <div>
                  <span className="muted small">Reserved</span>
                  <strong className="mono">{microToUsd(selected.balance.reservedMicro)} USD</strong>
                </div>
                <div>
                  <span className="muted small">Lifetime charged</span>
                  <strong className="mono">{microToUsd(selected.chargedMicro)} USD</strong>
                </div>
                <div>
                  <span className="muted small">Joined</span>
                  <strong>{timestamp(selected.createdAt)}</strong>
                </div>
                <div>
                  <span className="muted small">Last seen</span>
                  <strong>{selected.lastSeenAt ? timestamp(selected.lastSeenAt) : '—'}</strong>
                </div>
              </div>

              {selected.disabled && selected.disabledReason && (
                <p className="callout small">Disabled: {selected.disabledReason}</p>
              )}

              <div className="user-actions">
                <label className="field-inline">
                  Reason
                  <input
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="Shown in the audit log"
                    maxLength={280}
                  />
                </label>
                <button
                  type="button"
                  className={selected.disabled ? 'primary small' : 'small'}
                  disabled={actionBusy !== null}
                  onClick={() => void setDisabled(selected, !selected.disabled)}
                >
                  {actionBusy === `access-${!selected.disabled}`
                    ? 'Working...'
                    : selected.disabled
                      ? 'Enable access'
                      : 'Disable access'}
                </button>
                {selected.role === 'admin' ? (
                  <button
                    type="button"
                    className="small"
                    disabled={actionBusy !== null}
                    onClick={() => void setRole(selected, 'user')}
                  >
                    Remove admin
                  </button>
                ) : (
                  <button
                    type="button"
                    className="small"
                    disabled={actionBusy !== null}
                    onClick={() => void setRole(selected, 'admin')}
                  >
                    Make admin
                  </button>
                )}
                <button
                  type="button"
                  className="ghost small"
                  disabled={actionBusy !== null || detail.sessions.length === 0}
                  onClick={() => void revokeSessions(selected)}
                >
                  {actionBusy === 'sessions' ? 'Revoking...' : 'Sign out sessions'}
                </button>
              </div>

              <div className="user-columns">
                <section>
                  <h3>API keys</h3>
                  {detail.keys.length === 0 ? (
                    <p className="muted small">No keys.</p>
                  ) : (
                    <ul className="plain-list">
                      {detail.keys.map((key) => (
                        <li key={key.id}>
                          <span className="mono small">{key.prefix}…</span>
                          <span className="muted small">
                            {key.name} · {key.revokedAt ? 'revoked' : 'active'} · {key.scopes.join(', ')}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section>
                  <h3>Sessions</h3>
                  {detail.sessions.length === 0 ? (
                    <p className="muted small">No active sessions.</p>
                  ) : (
                    <ul className="plain-list">
                      {detail.sessions.map((session) => (
                        <li key={session.id}>
                          <span className="small">{session.ipAddress || 'unknown IP'}</span>
                          <span className="muted small">
                            {session.userAgent ? session.userAgent.slice(0, 48) : 'unknown agent'} ·
                            expires {timestamp(session.expiresAt)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>

              <section>
                <h3>Credit adjustment</h3>
                <form className="inline wrap" onSubmit={adjust}>
                  <label className="field-inline">
                    Amount (USD)
                    <input
                      value={adjustUsd}
                      onChange={(event) => setAdjustUsd(event.target.value)}
                      inputMode="decimal"
                      placeholder="5.00 or -2.50"
                      aria-label="Adjustment amount in USD"
                    />
                  </label>
                  <label className="field-inline">
                    Reason
                    <input
                      value={adjustReason}
                      onChange={(event) => setAdjustReason(event.target.value)}
                      placeholder="Compensating credit"
                      aria-label="Adjustment reason"
                    />
                  </label>
                  <button className="small" type="submit" disabled={actionBusy !== null}>
                    {actionBusy === 'adjust' ? 'Applying...' : 'Apply adjustment'}
                  </button>
                </form>
              </section>

              <div className="user-columns">
                <section>
                  <h3>Recent usage</h3>
                  {detail.usage.length === 0 ? (
                    <p className="muted small">No usage yet.</p>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th scope="col">Model</th>
                            <th scope="col" className="num">Tokens</th>
                            <th scope="col" className="num">Charged</th>
                            <th scope="col">When</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.usage.map((record) => (
                            <tr key={record.requestId}>
                              <td className="mono small">{record.model}</td>
                              <td className="num small">
                                {record.promptTokens + record.completionTokens}
                              </td>
                              <td className="num mono small">{microToUsd(record.priceMicro)}</td>
                              <td className="muted small">{timestamp(record.createdAt)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                <section>
                  <h3>Recent ledger</h3>
                  {!ledger || ledger.entries.length === 0 ? (
                    <p className="muted small">No entries.</p>
                  ) : (
                    <ul className="plain-list">
                      {ledger.entries.slice(0, 8).map((entry) => (
                        <li key={entry.id}>
                          <span className="small">{entry.kind}</span>
                          <span className="muted small mono">
                            {entry.amountMicro} micro · {entry.ref}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
