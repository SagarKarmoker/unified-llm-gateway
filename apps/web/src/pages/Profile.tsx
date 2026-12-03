import { useEffect, useState } from 'react';
import { api, errorMessage, timestamp } from '../api';
import { Badge, Card, ErrorBox, Loading, PageHeader } from '../components/ui';
import type { Me } from '../types';

interface SessionRecord {
  id: string;
  token: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt: string;
  updatedAt?: string;
  expiresAt: string;
}

function describeAgent(userAgent: string | null | undefined): string {
  if (!userAgent) return 'Unknown device';
  if (/firefox/i.test(userAgent)) return 'Firefox';
  if (/edg\//i.test(userAgent)) return 'Edge';
  if (/chrome|chromium/i.test(userAgent)) return 'Chrome';
  if (/safari/i.test(userAgent)) return 'Safari';
  if (/curl|node|python|httpie/i.test(userAgent)) return 'Script client';
  return userAgent.slice(0, 48);
}

function platformOf(userAgent: string | null | undefined): string {
  if (!userAgent) return '';
  if (/windows/i.test(userAgent)) return 'Windows';
  if (/mac os|macintosh/i.test(userAgent)) return 'macOS';
  if (/android/i.test(userAgent)) return 'Android';
  if (/iphone|ipad|ios/i.test(userAgent)) return 'iOS';
  if (/linux/i.test(userAgent)) return 'Linux';
  return '';
}

/**
 * Profile and security. Identity lives in Better Auth, so this page talks to its endpoints
 * directly (same origin, session cookie) rather than duplicating password hashing in the domain.
 */
export function ProfilePage({
  me,
  onRefreshSession,
}: {
  me: Me;
  onRefreshSession: () => Promise<void>;
}) {
  const [name, setName] = useState(me.user.name ?? '');
  const [savingName, setSavingName] = useState(false);
  const [nameNotice, setNameNotice] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const [sessions, setSessions] = useState<SessionRecord[] | null>(null);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [busySession, setBusySession] = useState<string | null>(null);

  const loadSessions = async () => {
    setSessionsError(null);
    try {
      const result = await api<SessionRecord[] | { data: SessionRecord[] }>('/api/auth/list-sessions');
      const list = Array.isArray(result) ? result : result.data;
      setSessions(
        [...list].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
      );
    } catch (cause) {
      setSessionsError(errorMessage(cause, 'Could not load sessions'));
    }
  };

  useEffect(() => {
    void loadSessions();
  }, []);

  const saveName = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 1) {
      setNameError('Name cannot be empty');
      return;
    }
    setSavingName(true);
    setNameError(null);
    setNameNotice(null);
    try {
      await api('/api/auth/update-user', { method: 'POST', body: JSON.stringify({ name: trimmed }) });
      await onRefreshSession();
      setNameNotice('Name updated.');
    } catch (cause) {
      setNameError(errorMessage(cause, 'Could not update your name'));
    } finally {
      setSavingName(false);
    }
  };

  const savePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    setPasswordNotice(null);
    if (newPassword.length < 12) {
      setPasswordError('Use at least 12 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('The new passwords do not match.');
      return;
    }
    setSavingPassword(true);
    try {
      await api('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword, revokeOtherSessions: true }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordNotice('Password changed. Other sessions were signed out.');
      await loadSessions();
    } catch (cause) {
      setPasswordError(errorMessage(cause, 'Could not change the password'));
    } finally {
      setSavingPassword(false);
    }
  };

  const revoke = async (session: SessionRecord) => {
    setBusySession(session.id);
    setSessionsError(null);
    try {
      await api('/api/auth/revoke-session', {
        method: 'POST',
        body: JSON.stringify({ token: session.token }),
      });
      await loadSessions();
    } catch (cause) {
      setSessionsError(errorMessage(cause, 'Could not revoke that session'));
    } finally {
      setBusySession(null);
    }
  };

  const revokeOthers = async () => {
    setBusySession('others');
    setSessionsError(null);
    try {
      await api('/api/auth/revoke-other-sessions', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await loadSessions();
    } catch (cause) {
      setSessionsError(errorMessage(cause, 'Could not revoke the other sessions'));
    } finally {
      setBusySession(null);
    }
  };

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Account"
        title="Profile & security"
        description="Your sign-in identity, password and active sessions. API keys are separate and live under API keys."
        actions={
          <Badge tone={me.user.role === 'admin' ? 'good' : 'neutral'}>{me.user.role}</Badge>
        }
      />

      <div className="profile-grid">
        <Card title="Identity" description="Shown across the console and on invoices.">
          <form className="stack-tight" onSubmit={saveName}>
            <label>
              Display name
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={80}
                autoComplete="name"
                required
              />
            </label>
            <label>
              Email
              <input value={me.user.email} readOnly aria-describedby="email-hint" />
            </label>
            <p className="hint" id="email-hint">
              Email changes are disabled in this deployment — it is the login identifier and there
              is no verification channel yet.
            </p>
            {nameError && <p className="error small">{nameError}</p>}
            {nameNotice && <p className="ok small">{nameNotice}</p>}
            <div>
              <button className="primary" type="submit" disabled={savingName || name.trim() === me.user.name}>
                {savingName ? 'Saving...' : 'Save name'}
              </button>
            </div>
          </form>
        </Card>

        <Card title="Password" description="At least 12 characters. Changing it signs out other sessions.">
          <form className="stack-tight" onSubmit={savePassword}>
            <label>
              Current password
              <input
                type="password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                autoComplete="current-password"
                required
              />
            </label>
            <label>
              New password
              <input
                type="password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                autoComplete="new-password"
                minLength={12}
                required
              />
            </label>
            <label>
              Confirm new password
              <input
                type="password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                autoComplete="new-password"
                minLength={12}
                required
              />
            </label>
            {passwordError && <p className="error small">{passwordError}</p>}
            {passwordNotice && <p className="ok small">{passwordNotice}</p>}
            <div>
              <button
                className="primary"
                type="submit"
                disabled={savingPassword || !currentPassword || !newPassword}
              >
                {savingPassword ? 'Updating...' : 'Change password'}
              </button>
            </div>
          </form>
        </Card>

        <Card
          className="profile-sessions"
          title="Active sessions"
          description="Every browser or script holding a session cookie for this account."
          actions={
            <button
              type="button"
              className="ghost small"
              onClick={() => void revokeOthers()}
              disabled={busySession !== null || (sessions?.length ?? 0) < 2}
            >
              {busySession === 'others' ? 'Revoking...' : 'Sign out other sessions'}
            </button>
          }
        >
          {sessionsError && <ErrorBox message={sessionsError} onRetry={() => void loadSessions()} />}
          {!sessions && !sessionsError && <Loading label="Loading sessions..." />}
          {sessions && sessions.length === 0 && <p className="muted small">No active sessions.</p>}
          {sessions && sessions.length > 0 && (
            <ul className="session-list">
              {sessions.map((session) => (
                <li key={session.id} className="session-row">
                  <div>
                    <strong>
                      {describeAgent(session.userAgent)}
                      {platformOf(session.userAgent) && (
                        <span className="muted"> · {platformOf(session.userAgent)}</span>
                      )}
                    </strong>
                    <span className="muted small">
                      {session.ipAddress || 'unknown IP'} · started {timestamp(session.createdAt)} ·
                      expires {timestamp(session.expiresAt)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => void revoke(session)}
                    disabled={busySession !== null}
                    aria-label={`Revoke session from ${describeAgent(session.userAgent)}`}
                  >
                    {busySession === session.id ? 'Revoking...' : 'Revoke'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
