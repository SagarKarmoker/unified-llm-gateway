import { Logo } from './Logo';

export function PublicHeader({ onAuth }: { onAuth?: (mode: 'signin' | 'signup') => void }) {
  return (
    <header className="topbar public">
      <div className="topbar-inner">
        <a className="brand" href="#/" aria-label="Gateway home">
          <Logo />
          <span className="brand-word">gateway</span>
        </a>

        <nav className="topnav" aria-label="Primary">
          <a href="#/models">Models</a>
          <a href="/docs" target="_blank" rel="noreferrer">
            Docs <span aria-hidden="true">↗</span>
          </a>
          <a href="#pricing">Pricing</a>
          <a href="#how">How it works</a>
        </nav>

        <div className="topbar-right">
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
