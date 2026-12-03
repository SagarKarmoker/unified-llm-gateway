import { useCallback, useEffect, useState } from 'react';
import { api, microToUsd } from './api';
import { Logo } from './components/Logo';
import { PublicHeader } from './components/PublicHeader';
import { AuthPage } from './pages/Auth';
import { CreditsPage } from './pages/Credits';
import { KeysPage } from './pages/Keys';
import { LandingPage } from './pages/Landing';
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
  { route: 'models', label: 'Models' },
  { route: 'keys', label: 'Keys' },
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
type PublicRoute = 'home' | 'models' | 'signin' | 'signup';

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

function parsePublicRoute(hash: string): PublicRoute {
  const raw = hash.replace(/^#\/?/, '').replace(/\/+$/, '');
  if (raw === 'models') return 'models';
  if (raw === 'signin') return 'signin';
  if (raw === 'signup') return 'signup';
  return 'home';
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
        Loading…
      </div>
    );
  }
  if (!me) return <PublicShell onSignedIn={refresh} />;

  return <Shell me={me} onRefreshSession={refresh} onSignedOut={() => setMe(null)} />;
}

/** Logged-out surface: marketing home, public catalog, auth. */
function PublicShell({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const [route, setRoute] = useState<PublicRoute>(() => parsePublicRoute(window.location.hash));

  useEffect(() => {
    const sync = () => setRoute(parsePublicRoute(window.location.hash));
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  useEffect(() => {
    if (route === 'home') window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [route]);

  return (
    <div className="app public-app">
      <button
        type="button"
        className="skip"
        onClick={() => document.getElementById('main')?.focus()}
      >
        Skip to content
      </button>
      <PublicHeader />
      <main id="main" className="public-main" tabIndex={-1}>
        {route === 'models' ? (
          <div className="content">
            <ModelsPage signedIn={false} />
          </div>
        ) : route === 'signin' || route === 'signup' ? (
          <AuthPage initialMode={route} onSignedIn={onSignedIn} />
        ) : (
          <LandingPage />
        )}
      </main>
    </div>
  );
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
  const inAdmin = route.startsWith('admin/');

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
  const initial = product.slice(0, 1).toUpperCase();

  return (
    <div className="app">
      <button
        type="button"
        className="skip"
        onClick={() => document.getElementById('main')?.focus()}
      >
        Skip to content
      </button>

      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#/overview" aria-label="Gateway home">
            <Logo />
            <span className="brand-word">gateway</span>
          </a>

          <nav className="topnav" aria-label="Primary">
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
              <a
                href="#/admin/settings"
                className={inAdmin ? 'active' : undefined}
                aria-current={inAdmin ? 'page' : undefined}
              >
                Admin
              </a>
            )}
            <a className="nav-docs" href="/docs" target="_blank" rel="noreferrer">
              Docs <span aria-hidden="true">↗</span>
            </a>
          </nav>

          <div className="topbar-right">
            <a className="credit-pill" href="#/credits" title="Available credit">
              <span className="credit-label">Credit</span>
              <strong className="mono">{microToUsd(me.balance.availableMicro)}</strong>
              <span className="credit-label">USD</span>
            </a>
            <a className="button primary small" href="#/credits">
              Top up
            </a>
            <div className="account">
              <span className="avatar" aria-hidden="true">
                {initial}
              </span>
              <span className="account-name">{product}</span>
              <button type="button" className="ghost small" onClick={() => void signOut()}>
                Sign out
              </button>
            </div>
          </div>
        </div>

        {inAdmin && isAdmin && (
          <div className="subnav">
            <div className="subnav-inner">
              <span className="subnav-label">Admin</span>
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
              <span className="grow" />
              <span className="muted small">{me.user.email}</span>
            </div>
          </div>
        )}
      </header>

      <main className="content" id="main" tabIndex={-1}>
        {inAdmin && !isAdmin ? (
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
