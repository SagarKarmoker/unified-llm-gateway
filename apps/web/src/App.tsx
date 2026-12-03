import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, microToUsd } from './api';
import { CommandPalette, type CommandItem } from './components/CommandPalette';
import {
  ADMIN_NAV,
  ConsoleSidebar,
  WORKSPACE_NAV,
} from './components/ConsoleSidebar';
import { PublicHeader } from './components/PublicHeader';
import { ApiDocsPage } from './pages/ApiDocs';
import { ThemeToggle } from './components/ThemeToggle';
import { AuthPage } from './pages/Auth';
import { CreditsPage } from './pages/Credits';
import { KeysPage } from './pages/Keys';
import { LandingPage } from './pages/Landing';
import { ModelDetailPage } from './pages/ModelDetail';
import { ModelsPage } from './pages/Models';
import { OverviewPage } from './pages/Overview';
import { PlaygroundPage } from './pages/Playground';
import { PricingPage } from './pages/Pricing';
import { ProfilePage } from './pages/Profile';
import { UsagePage } from './pages/Usage';
import { AdminCatalogPage } from './pages/admin/Catalog';
import { AdminProvidersPage } from './pages/admin/Providers';
import { AdminReconciliationPage } from './pages/admin/Reconciliation';
import { AdminSettingsPage } from './pages/admin/Settings';
import { AdminUsersPage } from './pages/admin/Users';
import { useApi } from './hooks/useApi';
import type { Me, PublicModel } from './types';

type Route =
  | (typeof WORKSPACE_NAV)[number]['route']
  | (typeof ADMIN_NAV)[number]['route']
  | 'pricing'
  | 'profile'
  | 'docs'
  | `models/${string}`;

type PublicRoute = 'home' | 'models' | 'pricing' | 'docs' | 'signin' | 'signup' | `models/${string}`;

const KNOWN_ROUTES: readonly string[] = [
  ...WORKSPACE_NAV.map((item) => item.route),
  ...ADMIN_NAV.map((item) => item.route),
];

/** Hash routing keeps the static build deployable anywhere (ADR-0011); old links still resolve. */
function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '').replace(/\/+$/, '');
  if (raw === '' || raw === 'console') return 'overview';
  if (raw === 'admin') return 'admin/settings';
  if (raw === 'pricing') return 'pricing';
  if (raw === 'profile') return 'profile';
  if (raw === 'docs') return 'docs';
  if (raw.startsWith('models/')) return decodeURIComponent(raw) as Route;
  return KNOWN_ROUTES.includes(raw) ? (raw as Route) : 'overview';
}

function parsePublicRoute(hash: string): PublicRoute {
  const raw = hash.replace(/^#\/?/, '').replace(/\/+$/, '');
  if (raw === 'models') return 'models';
  if (raw === 'pricing') return 'pricing';
  if (raw === 'docs') return 'docs';
  if (raw === 'profile') return 'signin';
  if (raw.startsWith('models/')) return decodeURIComponent(raw) as PublicRoute;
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

/** Logged-out surface: marketing home, public catalog, model detail, auth. */
function PublicShell({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const [route, setRoute] = useState<PublicRoute>(() => parsePublicRoute(window.location.hash));
  const [searchOpen, setSearchOpen] = useState(false);
  const models = useApi<{ data: PublicModel[] }>('/public/models');

  useEffect(() => {
    const sync = () => setRoute(parsePublicRoute(window.location.hash));
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (route === 'home' || route === 'pricing') {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }, [route]);

  // Deep links like `/#how` are section anchors, not routes: scroll to them once rendered.
  useEffect(() => {
    const hash = window.location.hash;
    if (hash.startsWith('#/') || hash.length < 2) return;
    const target = document.getElementById(hash.slice(1));
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [route]);

  const items = useMemo<CommandItem[]>(() => {
    const pages: CommandItem[] = [
      { id: 'home', label: 'Home', href: '#/' },
      { id: 'models', label: 'Models', hint: 'catalog', href: '#/models' },
      { id: 'pricing', label: 'Pricing', hint: 'list prices', href: '#/pricing' },
      { id: 'docs', label: 'API reference', hint: 'endpoints', href: '#/docs' },
      { id: 'signin', label: 'Sign in', href: '#/signin' },
      { id: 'signup', label: 'Create account', href: '#/signup' },
    ];
    const modelItems = (models.data?.data ?? []).map((model) => ({
      id: `model-${model.id}`,
      label: model.id,
      hint: model.provider.name,
      href: `#/models/${encodeURIComponent(model.id)}`,
    }));
    return [...pages, ...modelItems];
  }, [models.data]);

  const detailAlias = route.startsWith('models/') ? route.slice('models/'.length) : null;

  return (
    <div className="app public-app">
      <button
        type="button"
        className="skip"
        onClick={() => document.getElementById('main')?.focus()}
      >
        Skip to content
      </button>
      <PublicHeader>
        <ThemeToggle />
      </PublicHeader>
      <main id="main" className="public-main" tabIndex={-1}>
        {detailAlias ? (
          <div className="content">
            <ModelDetailPage alias={detailAlias} signedIn={false} />
          </div>
        ) : route === 'models' ? (
          <div className="content">
            <ModelsPage signedIn={false} />
          </div>
        ) : route === 'pricing' ? (
          <div className="content">
            <PricingPage />
          </div>
        ) : route === 'docs' ? (
          <div className="content">
            <ApiDocsPage viewer="anonymous" />
          </div>
        ) : route === 'signin' || route === 'signup' ? (
          <AuthPage initialMode={route} onSignedIn={onSignedIn} />
        ) : (
          <LandingPage />
        )}
      </main>
      <CommandPalette open={searchOpen} onClose={() => setSearchOpen(false)} items={items} />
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
  const [searchOpen, setSearchOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const models = useApi<{ data: PublicModel[] }>('/public/models');
  const isAdmin = me.user.role === 'admin';
  const inAdmin = route.startsWith('admin/');

  useEffect(() => {
    const sync = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sidebarOpen]);

  // A hand-typed admin URL must not render an admin section for a non-admin session.
  useEffect(() => {
    if (!isAdmin && route.startsWith('admin/')) window.location.hash = '#/overview';
  }, [isAdmin, route]);

  const signOut = async () => {
    await api('/api/auth/sign-out', { method: 'POST' }).catch(() => undefined);
    onSignedOut();
  };

  const items = useMemo<CommandItem[]>(() => {
    const pages: CommandItem[] = [
      ...WORKSPACE_NAV.map((item) => ({
        id: `nav-${item.route}`,
        label: item.label,
        hint: 'workspace',
        href: `#/${item.route}`,
      })),
      { id: 'nav-profile', label: 'Profile & security', hint: 'account', href: '#/profile' },
      { id: 'nav-pricing', label: 'Pricing', hint: 'list prices', href: '#/pricing' },
      { id: 'nav-docs', label: 'API reference', hint: 'opens docs', href: '/docs' },
    ];
    if (isAdmin) {
      pages.push(
        ...ADMIN_NAV.map((item) => ({
          id: `nav-${item.route}`,
          label: `Admin · ${item.label}`,
          hint: 'admin',
          href: `#/${item.route}`,
        })),
      );
    }
    const modelItems = (models.data?.data ?? []).map((model) => ({
      id: `model-${model.id}`,
      label: model.id,
      hint: model.provider.name,
      href: `#/models/${encodeURIComponent(model.id)}`,
    }));
    return [...pages, ...modelItems];
  }, [isAdmin, models.data]);

  const detailAlias = route.startsWith('models/') ? route.slice('models/'.length) : null;
  const navItem =
    WORKSPACE_NAV.find((item) => item.route === route) ??
    ADMIN_NAV.find((item) => item.route === route);
  const crumb = detailAlias
    ? 'Model detail'
    : route === 'profile'
      ? 'Profile'
      : route === 'pricing'
        ? 'Pricing'
        : route === 'docs'
          ? 'API docs'
          : (navItem?.label ?? 'Overview');

  return (
    <div className="console-shell">
      <button
        type="button"
        className="skip"
        onClick={() => document.getElementById('main')?.focus()}
      >
        Skip to content
      </button>

      <ConsoleSidebar
        me={me}
        route={route}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onSignOut={() => void signOut()}
      />

      <div className="console-main">
        <header className="console-topbar">
          <button
            type="button"
            className="ghost small menu-button"
            aria-label="Open navigation"
            aria-expanded={sidebarOpen}
            onClick={() => setSidebarOpen(true)}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <span className="console-crumb">{crumb}</span>
          <button
            type="button"
            className="search-trigger"
            onClick={() => setSearchOpen(true)}
            aria-label="Search pages and models"
          >
            <span aria-hidden="true">⌕</span> <span className="search-label">Search</span>{' '}
            <kbd>⌘K</kbd>
          </button>
          <div className="grow" />
          <a className="ghost small topbar-link" href="/docs" target="_blank" rel="noreferrer">
            Swagger UI <span aria-hidden="true">↗</span>
          </a>
        </header>

        <main className="content console-content" id="main" tabIndex={-1}>
          {detailAlias ? (
            <ModelDetailPage alias={detailAlias} signedIn />
          ) : route === 'profile' ? (
            <ProfilePage me={me} onRefreshSession={onRefreshSession} />
          ) : inAdmin && !isAdmin ? (
            <OverviewPage me={me} />
          ) : (
            renderRoute(route, me, onRefreshSession)
          )}
        </main>
      </div>

      <CommandPalette open={searchOpen} onClose={() => setSearchOpen(false)} items={items} />
    </div>
  );
}

function renderRoute(route: Route, me: Me, onRefreshSession: () => Promise<void>) {
  switch (route) {
    case 'overview':
      return <OverviewPage me={me} />;
    case 'playground':
      return <PlaygroundPage />;
    case 'keys':
      return <KeysPage />;
    case 'models':
      return <ModelsPage />;
    case 'credits':
      return <CreditsPage me={me} onRefreshSession={onRefreshSession} />;
    case 'usage':
      return <UsagePage />;
    case 'pricing':
      return <PricingPage />;
    case 'docs':
      return <ApiDocsPage viewer={me.user.role === 'admin' ? 'admin' : 'user'} />;
    case 'admin/users':
      return <AdminUsersPage />;
    case 'admin/settings':
      return <AdminSettingsPage />;
    case 'admin/providers':
      return <AdminProvidersPage />;
    case 'admin/models':
      return <AdminCatalogPage />;
    case 'admin/reconciliation':
      return <AdminReconciliationPage />;
    default:
      return <OverviewPage me={me} />;
  }
}
