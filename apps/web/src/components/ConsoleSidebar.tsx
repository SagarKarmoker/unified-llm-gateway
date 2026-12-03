import { useEffect, useState } from 'react';
import { microToUsd } from '../api';
import type { Me } from '../types';
import { Logo } from './Logo';
import { ThemeToggle } from './ThemeToggle';

export interface SidebarItem {
  readonly route: string;
  readonly label: string;
  readonly icon: keyof typeof ICONS;
}

export const WORKSPACE_NAV: readonly SidebarItem[] = [
  { route: 'overview', label: 'Overview', icon: 'grid' },
  { route: 'playground', label: 'Playground', icon: 'chat' },
  { route: 'models', label: 'Models', icon: 'cube' },
  { route: 'keys', label: 'API keys', icon: 'key' },
  { route: 'credits', label: 'Credits', icon: 'card' },
  { route: 'usage', label: 'Usage', icon: 'chart' },
  { route: 'docs', label: 'API docs', icon: 'book' },
] as const;

export const ADMIN_NAV: readonly SidebarItem[] = [
  { route: 'admin/users', label: 'Users', icon: 'user' },
  { route: 'admin/settings', label: 'Settings', icon: 'sliders' },
  { route: 'admin/providers', label: 'Providers', icon: 'server' },
  { route: 'admin/models', label: 'Catalog', icon: 'layers' },
  { route: 'admin/reconciliation', label: 'Reconciliation', icon: 'check' },
] as const;

const ICONS = {
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  chat: <path d="M21 12a8 8 0 0 1-8 8H5l-2 2V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8Z" />,
  cube: (
    <>
      <path d="M12 3 3 8v8l9 5 9-5V8l-9-5Z" />
      <path d="M3 8l9 5 9-5M12 21V13" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="8" r="4" />
      <path d="M11 11l9 9M17 17l2-2M14 14l2-2" />
    </>
  ),
  card: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 10h18" />
    </>
  ),
  chart: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  sliders: (
    <>
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="18" cy="18" r="2" />
    </>
  ),
  server: (
    <>
      <rect x="3" y="4" width="18" height="7" rx="2" />
      <rect x="3" y="13" width="18" height="7" rx="2" />
      <path d="M7 7.5h.01M7 16.5h.01" />
    </>
  ),
  layers: (
    <>
      <path d="M12 3 3 8l9 5 9-5-9-5Z" />
      <path d="M3 13l9 5 9-5" />
    </>
  ),
  check: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  book: (
    <>
      <path d="M4 5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 1-2-2V5Z" />
      <path d="M8 3v18M12 7h4M12 11h4" />
    </>
  ),
  logout: <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3" />,
} as const;

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg
      className="side-icon"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICONS[name]}
    </svg>
  );
}

export function ConsoleSidebar({
  me,
  route,
  open,
  onClose,
  onSignOut,
}: {
  me: Me;
  route: string;
  open: boolean;
  onClose: () => void;
  onSignOut: () => void;
}) {
  const isAdmin = me.user.role === 'admin';
  const [balance, setBalance] = useState(me.balance.availableMicro);

  useEffect(() => setBalance(me.balance.availableMicro), [me.balance.availableMicro]);
  useEffect(() => {
    onClose();
    // Close the drawer whenever the route changes; `onClose` is stable enough for this purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);

  const product = me.user.name || me.user.email;
  const initial = product.slice(0, 1).toUpperCase();

  const link = (item: SidebarItem, inAdmin: boolean) => {
    const active = inAdmin ? route === item.route : route === item.route;
    return (
      <a
        key={item.route}
        href={`#/${item.route}`}
        className={active ? 'side-link active' : 'side-link'}
        aria-current={active ? 'page' : undefined}
      >
        <Icon name={item.icon} />
        <span>{item.label}</span>
      </a>
    );
  };

  return (
    <>
      <div
        className={open ? 'side-backdrop open' : 'side-backdrop'}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className={open ? 'sidebar open' : 'sidebar'} aria-label="Workspace">
        <a className="side-brand" href="#/overview" aria-label="Gateway home">
          <Logo />
          <span className="brand-word">gateway</span>
        </a>

        <nav className="side-nav" aria-label="Main">
          <span className="side-label">Workspace</span>
          {WORKSPACE_NAV.map((item) => link(item, false))}

          {isAdmin && (
            <>
              <span className="side-label side-label-gap">Admin</span>
              {ADMIN_NAV.map((item) => link(item, true))}
            </>
          )}
        </nav>

        <div className="side-foot">
          <a className="side-credit" href="#/credits" title="Available credit">
            <span className="side-credit-label">Available credit</span>
            <strong className="mono">{microToUsd(balance)}</strong>
            <span className="side-credit-usd">USD</span>
          </a>
          <a className="button primary small block" href="#/credits">
            Top up
          </a>

          <a
            className={route === 'profile' ? 'side-account active' : 'side-account'}
            href="#/profile"
            aria-current={route === 'profile' ? 'page' : undefined}
          >
            <span className="avatar" aria-hidden="true">
              {initial}
            </span>
            <span className="side-account-text">
              <span className="side-account-name">{product}</span>
              <span className="side-account-mail">{me.user.email}</span>
            </span>
            <Icon name="user" />
          </a>

          <div className="side-actions">
            <ThemeToggle />
            <button type="button" className="ghost small" onClick={onSignOut}>
              <Icon name="logout" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
