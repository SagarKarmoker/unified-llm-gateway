import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { AdminPage } from './pages/Admin';
import { AuthPage } from './pages/Auth';
import { ConsolePage } from './pages/Console';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface Me {
  user: SessionUser;
  balance: { availableMicro: string; reservedMicro: string; availableUsd: string };
}

type Tab = 'console' | 'admin';

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('console');

  const refresh = useCallback(async () => {
    try {
      setMe(await api<Me>('/console/me'));
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onHash = () => setTab(window.location.hash === '#admin' ? 'admin' : 'console');
    window.addEventListener('hashchange', onHash);
    onHash();
    return () => window.removeEventListener('hashchange', onHash);
  }, [refresh]);

  if (loading) return <div className="center muted">Loading…</div>;
  if (!me) return <AuthPage onSignedIn={refresh} />;

  const isAdmin = me.user.role === 'admin';

  const logout = async () => {
    await api('/api/auth/sign-out', { method: 'POST' }).catch(() => undefined);
    setMe(null);
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="dot" /> Gateway
        </div>
        <nav>
          <a className={tab === 'console' ? 'active' : ''} href="#console">
            Console
          </a>
          {isAdmin && (
            <a className={tab === 'admin' ? 'active' : ''} href="#admin">
              Admin
            </a>
          )}
          <a href="/docs" target="_blank" rel="noreferrer">
            API docs
          </a>
        </nav>
        <div className="sidebar-footer">
          <div className="balance">
            <span className="muted small">Balance</span>
            <strong>{Number(me.balance.availableUsd).toFixed(4)} USD</strong>
          </div>
          <div className="who">
            <span>{me.user.name || me.user.email}</span>
            <span className="muted small">{me.user.role}</span>
          </div>
          <button className="ghost" onClick={() => void logout()}>
            Sign out
          </button>
        </div>
      </aside>

      <main className="content">
        {tab === 'admin' && isAdmin ? (
          <AdminPage onRefreshSession={refresh} />
        ) : (
          <ConsolePage me={me} onRefreshSession={refresh} />
        )}
      </main>
    </div>
  );
}
