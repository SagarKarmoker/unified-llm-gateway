import type { ReactNode } from 'react';
import { Logo } from './Logo';

export function PublicHeader({
  onSearch,
  children,
}: {
  onSearch?: () => void;
  children?: ReactNode;
}) {
  return (
    <header className="topbar public">
      <div className="topbar-inner">
        <a className="brand" href="#/" aria-label="Gateway home">
          <Logo />
          <span className="brand-word">gateway</span>
        </a>

          {onSearch && (
            <button
              type="button"
              className="search-trigger"
              onClick={onSearch}
              aria-label="Search pages and models"
            >
              <span aria-hidden="true">⌕</span> <span className="search-label">Search</span> <kbd>⌘K</kbd>
            </button>
          )}

        <nav className="topnav" aria-label="Primary">
          <a href="#/models">Models</a>
          <a href="#/pricing">Pricing</a>
          <a href="/docs" target="_blank" rel="noreferrer">
            Docs <span aria-hidden="true">↗</span>
          </a>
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
