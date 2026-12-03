import { useState } from 'react';
import { api } from '../api';

export function AuthPage({
  onSignedIn,
  initialMode = 'signin',
}: {
  onSignedIn: () => Promise<void>;
  initialMode?: 'signin' | 'signup';
}) {
  const [mode, setMode] = useState<'signin' | 'signup'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'signup') {
        await api('/api/auth/sign-up/email', {
          method: 'POST',
          body: JSON.stringify({ name, email, password }),
        });
      } else {
        await api('/api/auth/sign-in/email', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
      }
      await onSignedIn();
    } catch (cause) {
      setError((cause as { message?: string }).message ?? 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <div className="auth-inner">
        <section className="auth-hero">
          <span className="eyebrow">Unified LLM gateway</span>
          <h1>
            One key.
            <br />
            Every model.
          </h1>
          <p className="auth-sub">
            Run any supported model behind one OpenAI-compatible API. Prepaid credits, automatic
            failover, and per-request billing you can audit to the micro-dollar.
          </p>

          <ul className="auth-points">
            <li>
              <strong>Prepaid, not postpaid.</strong> Credit is reserved before a request and settled
              after it, so a balance can never go negative.
            </li>
            <li>
              <strong>Failover built in.</strong> Aliases are routed to an ordered provider list; a
              failing provider is skipped before the first token.
            </li>
            <li>
              <strong>Provider-neutral.</strong> Chat, streaming and embeddings share one contract —
              swap models without changing client code.
            </li>
          </ul>

          <dl className="auth-stats">
            <div>
              <dt>Endpoint</dt>
              <dd className="mono">/v1</dd>
            </div>
            <div>
              <dt>Auth</dt>
              <dd>Bearer key</dd>
            </div>
            <div>
              <dt>Billing</dt>
              <dd>Per token</dd>
            </div>
          </dl>
        </section>

        <section className="auth-card" aria-label="Account access">
          <div className="card-head">
            <div className="card-title">
              <h2>{mode === 'signin' ? 'Sign in' : 'Create your account'}</h2>
              <p className="muted small">
                {mode === 'signin'
                  ? 'Use the email you signed up with.'
                  : 'Start with a key and prepaid credit. No card required.'}
              </p>
            </div>
          </div>

          <div className="tabs" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signin'}
              className={mode === 'signin' ? 'tab active' : 'tab'}
              onClick={() => setMode('signin')}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              className={mode === 'signup' ? 'tab active' : 'tab'}
              onClick={() => setMode('signup')}
            >
              Create account
            </button>
          </div>

          <form onSubmit={submit}>
            {mode === 'signup' && (
              <label>
                Name
                <input
                  name="name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  autoComplete="name"
                  required
                />
              </label>
            )}
            <label>
              Email
              <input
                name="email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="email"
                required
              />
            </label>
            <label>
              Password
              <span className="password-field">
                <input
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  minLength={12}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                  required
                />
                <button
                  type="button"
                  className="ghost small password-toggle"
                  onClick={() => setShowPassword((visible) => !visible)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? (
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 3l18 18" />
                      <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
                      <path d="M9.9 5.2A10.6 10.6 0 0 1 12 5c5.4 0 9 5.2 9 7 0 .5-.3 1.3-.9 2.2M6.3 6.9C4 8.6 3 10.4 3 12c0 1.8 3.6 7 9 7 1.4 0 2.7-.4 3.9-1" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 12s3.6-7 9-7 9 7 9 7-3.6 7-9 7-9-7-9-7Z" />
                      <circle cx="12" cy="12" r="2.6" />
                    </svg>
                  )}
                </button>
              </span>
              {mode === 'signup' && <span className="hint">At least 12 characters.</span>}
            </label>
            {error && (
              <div className="error" role="alert">
                {error}
              </div>
            )}
            <button className="primary block" type="submit" disabled={busy}>
              {busy ? 'Working…' : mode === 'signin' ? 'Sign in' : 'Create account'}
            </button>
          </form>

          <p className="muted small auth-fine">
            Sessions are httpOnly cookies. API keys are shown once and stored as scrypt hashes.
          </p>
        </section>
      </div>
    </div>
  );
}
