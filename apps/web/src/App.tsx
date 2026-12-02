import { useCallback, useEffect, useState } from 'react';
import { api, microToUsd } from './api';
import { AuthPage } from './pages/Auth';
import { CreditsPage } from './pages/Credits';
import { KeysPage } from './pages/Keys';
import { ModelsPage } from './pages/Models';
import { OverviewPage } from './pages/Overview';
import { UsagePage } from './pages/Usage';
import { AdminCatalogPage } from './pages/admin/Catalog';
import { AdminProvidersPage } from './pages/admin/Providers';
import { AdminReconciliationPage } from './pages/admin/Reconciliation';
import { AdminSettingsPage } from './pages/admin/Settings';
import type { Me } from './types';

const WORKSPACE_NAV = [
  { route: 'overview', label: 'Overview' },
  { route: 'keys', label: 'API keys' },
  { route: 'models', label: 'Models' },
  { route: 'credits', label: 'Credits' },
  { route: 'usage', label: 'Usage' },
] as const;

const ADMIN_NAV = [
  { route: 'admin/settings', label: 'Settings' },
  { route: 'admin/providers', label: 'Providers' },
  { route: 'admin/models', label: 'Models' },
  { route: 'admin/reconciliation', label: 'Reconciliation' },
] as const;

type Route = (typeof WORKSPACE_NAV)[number]['route'] | (typeof ADMIN_NAV)[number]['route'];

const KNOWN_ROUTES: readonly string[] = [
  ...WORKSPACE_NAV.map((item) => item.route),
  ...ADMIN_NAV.map((item) => item.route),
];

/** Hash routing keeps the static build deployable anywhere (ADR-0011); old links still resolve. */
function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '').replace(/\/+$/, '');
  if (raw === '' || raw === 'console') return 'overview';
  if (raw === 'admin') return 'admin/settings';
  return KNOWN_ROUTES.includes(raw) ? (raw as Route) : 'overview';
}

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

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
  }, [refresh]);

  if (loading) {
    return (
      <div className="center muted" role="status">
        Loading workspace…
      </div>
    );
  }
  if (!me) return <AuthPage onSignedIn={refresh} />;

  return <Shell me={me} onRefreshSession={refresh} onSignedOut={() => setMe(null)} />;
}

function Shell({
  me,
  onRefreshSession,
  onSignedOut,
}: {
  me: Me;
  onRefreshSession: () => Promise<void>;
  onSignedOut: () => void;
}) {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  const isAdmin = me.user.role === 'admin';

  useEffect(() => {
    const sync = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  // A hand-typed admin URL must not render an admin section for a non-admin session.
  useEffect(() => {
    if (!isAdmin && route.startsWith('admin/')) window.location.hash = '#/overview';
  }, [isAdmin, route]);

  const signOut = async () => {
    await api('/api/auth/sign-out', { method: 'POST' }).catch(() => undefined);
    onSignedOut();
  };

  const product = me.user.name || me.user.email;

  return (
    <div className="shell">
      <button
        type="button"
        className="skip"
        onClick={() => document.getElementById('main')?.focus()}
      >
        Skip to content
      </button>

      <aside className="sidebar">
        <a className="brand" href="#/overview">
          <span className="dot" aria-hidden="true" /> Gateway
        </a>

        <nav aria-label="Sections">
          <span className="nav-label">Workspace</span>
          {WORKSPACE_NAV.map((item) => (
            <a
              key={item.route}
              href={`#/${item.route}`}
              className={route === item.route ? 'active' : undefined}
              aria-current={route === item.route ? 'page' : undefined}
            >
              {item.label}
            </a>
          ))}

          {isAdmin && (
            <>
              <span className="nav-label">Admin</span>
              {ADMIN_NAV.map((item) => (
                <a
                  key={item.route}
                  href={`#/${item.route}`}
                  className={route === item.route ? 'active' : undefined}
                  aria-current={route === item.route ? 'page' : undefined}
                >
                  {item.label}
                </a>
              ))}
            </>
          )}

          <a className="nav-external" href="/docs" target="_blank" rel="noreferrer">
            API docs <span aria-hidden="true">↗</span>
          </a>
        </nav>

        <div className="sidebar-footer">
          <div className="balance">
            <span className="muted small">Available credit</span>
            <strong className="mono">{microToUsd(me.balance.availableMicro)} USD</strong>
            <a className="link small" href="#/credits">
              Add credit
            </a>
          </div>
          <div className="who">
            <span className="ellipsis">{product}</span>
            <span className="muted small">
              {me.user.email} · {me.user.role}
            </span>
          </div>
          <button type="button" className="ghost" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </aside>

      <main className="content" id="main" tabIndex={-1}>
        {/* The hash effect above corrects the URL; this keeps the admin UI from flashing first. */}
        {route.startsWith('admin/') && !isAdmin ? (
          <OverviewPage me={me} />
        ) : (
          renderRoute(route, me, onRefreshSession)
        )}
      </main>
    </div>
  );
}

function renderRoute(route: Route, me: Me, onRefreshSession: () => Promise<void>) {
  switch (route) {
    case 'overview':
      return <OverviewPage me={me} />;
    case 'keys':
      return <KeysPage />;
    case 'models':
      return <ModelsPage />;
    case 'credits':
      return <CreditsPage me={me} onRefreshSession={onRefreshSession} />;
    case 'usage':
      return <UsagePage />;
    case 'admin/settings':
      return <AdminSettingsPage />;
    case 'admin/providers':
      return <AdminProvidersPage />;
    case 'admin/models':
      return <AdminCatalogPage />;
    case 'admin/reconciliation':
      return <AdminReconciliationPage />;
  }
}
