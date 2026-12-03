import type { MouseEvent, ReactNode } from 'react';
import { Logo } from './Logo';

/**
 * In-page anchors cannot use a bare `#id` href: the app routes on the hash, so the browser jump and
 * the router fight each other and a second click on the same link does nothing. Scroll explicitly
 * and only update the hash for shareable URLs.
 */
function jumpToSection(event: MouseEvent<HTMLAnchorElement>, id: string): void {
  const target = document.getElementById(id);
  if (!target) return;
  event.preventDefault();
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  window.history.replaceState(null, '', `#${id}`);
}

export function PublicHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="topbar public no-search">
      <div className="topbar-inner">
        <a className="brand" href="#/" aria-label="Gateway home">
          <Logo />
          <span className="brand-word">gateway</span>
        </a>

        <nav className="topnav" aria-label="Primary">
          <a href="#/models">Models</a>
          <a href="#/pricing">Pricing</a>
          <a href="#/docs">API docs</a>
          <a href="#how" onClick={(event) => jumpToSection(event, 'how')}>
            How it works
          </a>
          <a className="nav-mobile-only" href="#/signin">
            Sign in
          </a>
        </nav>

        <div className="topbar-right">
          {children}
          <a className="ghost button small" href="#/signin">
            Sign in
          </a>
          <a className="button primary small" href="#/signup">
            Get an API key
          </a>
        </div>
      </div>
    </header>
  );
}
