import type { ReactNode } from 'react';
import { Logo } from './Logo';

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
          <a href="#how">How it works</a>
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
