'use client';
import { useState, useEffect, useCallback } from 'react';

import { SceneIntro } from '../layout/Studio';

import { Practice } from './Practice';

type Incident = {
  id: string;
  title: string;
  status: string;
  workflowTriggerStatus: string;
  temporalRunId: string | null;
};
type Approval = {
  id: string;
  action: string;
  reason: string;
  incidentId: string;
  expiresAt: string;
  context: { evidence: string[]; system: string };
};
async function request<T>(path: string, token: string, body?: unknown): Promise<T> {
  const response = await fetch('/api/v1/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    cache: 'no-store',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      ...(token.length > 0 ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    let serverMessage: string | undefined;
    try {
      const errBody = (await response.json()) as { readonly message?: unknown };
      if (typeof errBody.message === 'string' && errBody.message.trim().length > 0) {
        serverMessage = errBody.message.trim();
      }
    } catch {
      // ignore non-JSON error body
    }
    throw Error(
      response.status === 401
        ? 'Check your email and password, then sign in again.'
        : response.status === 403
          ? 'You do not have permission to do that.'
          : (serverMessage ?? 'We could not complete your request. Please try again.')
    );
  }
  return (await response.json()) as T;
}
export function LiveIncidents({ dashboard = false }: { dashboard?: boolean }): JSX.Element {
  const [token, setToken] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  const [jobs, setJobs] = useState<Incident[]>([]),
    [pending, setPending] = useState<Approval[]>([]);
  useEffect(() => {
    setToken(sessionStorage.getItem('nexus.dashboard') ?? '');
  }, []);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), 4000);
    return (): void => clearTimeout(timer);
  }, [busy]);
  const reload = useCallback(async () => {
    const [j, p] = await Promise.all([
      request<{ items: Incident[] }>('incidents', token),
      request<{ items: Approval[] }>('approvals/pending', token),
    ]);
    if (sessionStorage.getItem('nexus.dashboard') !== token) return;
    setJobs(j.items);
    setPending(p.items);
    setLoaded(true);
  }, [token]);
  useEffect(() => {
    if (!token) return;
    let fetching = false;
    const refresh = (): void => {
      const browser = globalThis as { document?: { hidden?: boolean } };
      if (fetching || browser.document?.hidden === true) return;
      fetching = true;
      void reload()
        .catch(() => setNotice('Unable to refresh. Check access or sign in again.'))
        .finally(() => {
          fetching = false;
        });
    };
    refresh();
    const timer = setInterval(refresh, 15000);
    return (): void => clearInterval(timer);
  }, [token, reload]);
  function perform(fn: () => Promise<void>): void {
    setBusy(true);
    setNotice('');
    void fn()
      .catch((err: unknown) => setNotice(err instanceof Error ? err.message : 'Request failed'))
      .finally(() => setBusy(false));
  }
  const [creating, setCreating] = useState(false);
  const [review, setReview] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [showPassword, setShowPassword] = useState(false);
  const [needsOrgId, setNeedsOrgId] = useState(false);
  const [login, showLogin] = useState(false);
  if (!token && !login)
    return (
      <Practice
        dashboard={dashboard}
        login={() => {
          showLogin(true);
          void fetch('/health', { cache: 'no-store', signal: AbortSignal.timeout(90000) }).catch(
            () => undefined
          );
        }}
      />
    );
  const fields = (form: unknown): Record<string, { value: string }> =>
    (form as { elements: Record<string, { value: string }> }).elements;
  return (
    <div className="incident-space">
      {!dashboard && (
        <SceneIntro route="approvals">
          <h1>Approval requests</h1>
        </SceneIntro>
      )}
      <div className="incident-title">
        <div>
          {dashboard && <h1>Incident overview</h1>}
          <p>
            {dashboard
              ? 'Track investigations and review proposed fixes.'
              : 'Review proposed changes before they run.'}
          </p>
        </div>
        {token && (
          <div className="incident-actions">
            <button disabled={busy} onClick={() => perform(reload)}>
              Refresh
            </button>
            <button
              onClick={() => {
                sessionStorage.removeItem('nexus.dashboard');
                setToken('');
                setPending([]);
                setJobs([]);
                setLoaded(false);
                setReview('');
                setNotice('');
                setCreating(false);
              }}
            >
              Sign out
            </button>
          </div>
        )}
      </div>
      {!token && <button onClick={() => showLogin(false)}>← Back to practice</button>}
      {slow && busy && (
        <p role="status">The service is starting up. Keep this page open while we wait.</p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!token ? (
        <div className="welcome-panel">
          <div className="welcome-art">
            <span className="sandbox-label">Practice workspace</span>
            <h2>
              From alert
              <br />
              to recovery.
            </h2>
            <p>
              Investigate a simulated outage, review the plan and verify the result. Your production
              services stay untouched.
            </p>
            <svg viewBox="0 0 520 172" aria-hidden="true" fill="none">
              <defs>
                <linearGradient id="wave" x2="1" y2=".35">
                  <stop stopColor="#9584ff" />
                  <stop offset=".52" stopColor="#80edff" />
                  <stop offset="1" stopColor="#d0aaff" />
                </linearGradient>
              </defs>
              {Array.from({ length: 25 }, (_, n) => (
                <path
                  key={n}
                  d={`M-10 ${60 + n * 4} C115 ${235 - n * 7} 168 ${-90 + n * 7} 268 ${70 + n * 3} S423 ${180 - n * 8} 540 ${24 + n * 4}`}
                  stroke="url(#wave)"
                  strokeWidth="1.45"
                  opacity={0.45 + n * 0.02}
                />
              ))}
            </svg>
          </div>
          <form
            className="incident-login"
            onSubmit={(ev) => {
              ev.preventDefault();
              const data = fields(ev.currentTarget);
              const email = data['email']?.value.trim() ?? '';
              const password = data['password']?.value ?? '';
              const organizationName = data['organizationName']?.value.trim() ?? '';
              const organizationId = data['organizationId']?.value.trim() ?? '';
              perform(async () => {
                const endpoint = authMode === 'signup' ? 'auth/register' : 'auth/login';
                const payload =
                  authMode === 'signup'
                    ? {
                        email,
                        password,
                        ...(organizationName.length >= 2 ? { organizationName } : {}),
                      }
                    : {
                        email,
                        password,
                        ...(organizationId.length > 0 ? { organizationId } : {}),
                      };
                try {
                  const session = await request<{ accessToken: string }>(endpoint, '', payload);
                  sessionStorage.setItem('nexus.dashboard', session.accessToken);
                  setNeedsOrgId(false);
                  setToken(session.accessToken);
                } catch (err: unknown) {
                  if (err instanceof Error && err.message.includes('organizationId')) {
                    setNeedsOrgId(true);
                  }
                  throw err;
                }
              });
            }}
          >
            <h2>{authMode === 'signup' ? 'Create account' : 'Sign in'}</h2>
            <p>
              {authMode === 'signup'
                ? 'Create a workspace account to start investigating incidents.'
                : 'Use your workspace account to continue.'}
            </p>
            {authMode === 'signin' && needsOrgId && (
              <label>
                Workspace ID (organizationId)
                <input
                  required
                  name="organizationId"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  enterKeyHint="next"
                  placeholder="Paste your organization UUID"
                />
              </label>
            )}
            {authMode === 'signup' && (
              <label>
                Workspace name (optional)
                <input
                  name="organizationName"
                  type="text"
                  minLength={2}
                  maxLength={100}
                  autoComplete="organization"
                  enterKeyHint="next"
                  placeholder="Acme Operations"
                />
              </label>
            )}
            <label>
              Email address
              <input
                required
                name="email"
                type="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="next"
                placeholder="you@company.com"
              />
            </label>
            <label>
              <span
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
              >
                <span>Password</span>
                <button
                  type="button"
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((prev) => !prev)}
                  style={{
                    background: 'transparent',
                    color: 'inherit',
                    border: 'none',
                    padding: 0,
                    font: 'inherit',
                    fontSize: '0.82rem',
                    textDecoration: 'underline',
                    cursor: 'pointer',
                  }}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </span>
              <input
                required
                name="password"
                type={showPassword ? 'text' : 'password'}
                minLength={8}
                autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                enterKeyHint="done"
                placeholder={authMode === 'signup' ? 'Minimum 8 characters' : 'Enter your password'}
              />
            </label>
            <button type="submit" disabled={busy}>
              {busy
                ? authMode === 'signup'
                  ? 'Creating account…'
                  : 'Signing in…'
                : authMode === 'signup'
                  ? 'Create account'
                  : 'Sign in'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setAuthMode((prev) => (prev === 'signin' ? 'signup' : 'signin'));
                setNotice('');
              }}
              style={{
                background: 'transparent',
                color: 'inherit',
                border: '1px solid currentColor',
                opacity: 0.85,
              }}
            >
              {authMode === 'signin'
                ? 'New to NEXUS? Create an account'
                : 'Already have an account? Sign in'}
            </button>
          </form>
        </div>
      ) : (
        <>
          <div className="incident-metrics">
            {[
              [
                'In progress',
                jobs.filter((j) => ['triaging', 'investigating', 'open'].includes(j.status)).length,
              ],
              ['Awaiting review', pending.length],
              ['Resolved', jobs.filter((j) => j.status === 'resolved').length],
            ].map(([label, value]) => (
              <div key={label}>
                {label}
                <strong>{loaded ? value : '—'}</strong>
              </div>
            ))}
          </div>
          <p className="sandbox-note">
            Practice workspace · Approvals only affect the simulated service.
          </p>
          {dashboard && (
            <div>
              <button
                className="primary-action"
                aria-expanded={creating}
                onClick={() => setCreating(!creating)}
              >
                {creating ? 'Cancel' : '＋ New incident'}
              </button>
            </div>
          )}
          {creating && (
            <form
              className="incident-box"
              onSubmit={(ev) => {
                ev.preventDefault();
                const data = fields(ev.currentTarget);
                perform(async () => {
                  const job = await request<Incident>('incidents', token, {
                    title: data['title']?.value.trim(),
                    severity: data['severity']?.value,
                    description: data['description']?.value.trim(),
                    autoApprove: true,
                    affectedServices: ['fixture'],
                    metadata: { dashboardRelay: true },
                  });
                  setCreating(false);
                  setNotice(
                    job.workflowTriggerStatus === 'triggered'
                      ? 'Incident submitted.'
                      : 'Incident saved. Investigation could not start.'
                  );
                  await reload();
                });
              }}
            >
              <label>
                Incident title
                <input required name="title" minLength={2} maxLength={250} />
              </label>
              <label>
                Severity
                <select name="severity" defaultValue="medium">
                  {['low', 'medium', 'high', 'critical'].map((level) => (
                    <option key={level}>{level}</option>
                  ))}
                </select>
              </label>
              <label>
                What happened?
                <textarea required name="description" maxLength={10000} />
              </label>
              <button disabled={busy} type="submit">
                Start investigation
              </button>
            </form>
          )}
          <div className="incident-box">
            <h2>Awaiting review</h2>
            {!pending.length && (
              <p>{loaded ? 'No changes need your approval.' : 'Loading requests…'}</p>
            )}
            {pending.map((p) => (
              <article key={p.id}>
                <h3>{jobs.find((j) => j.id === p.incidentId)?.title ?? p.action}</h3>
                <p>
                  {p.context.system === 'Local Temporal fixture'
                    ? 'Restore the simulated service after a failed health check.'
                    : p.reason}
                </p>
                {p.context.system !== 'Local Temporal fixture' &&
                  p.context.evidence.map((v, i) => <p key={i}>{v}</p>)}
                <p>Review by {new Date(p.expiresAt).toLocaleString()}</p>
                <div className="incident-actions">
                  {(['approve', 'reject'] as const).map((decision) => (
                    <button
                      key={decision}
                      className={decision === 'approve' ? 'primary-action' : ''}
                      disabled={busy}
                      onClick={() => {
                        if (review !== p.id + decision) {
                          setReview(p.id + decision);
                          return;
                        }
                        perform(async () => {
                          await request('approvals/' + p.id + '/decision', token, { decision });
                          setReview('');
                          setNotice('Decision recorded.');
                          await reload();
                        });
                      }}
                    >
                      {review === p.id + decision
                        ? 'Confirm ' + (decision === 'approve' ? 'approval' : 'rejection')
                        : decision === 'approve'
                          ? 'Approve'
                          : 'Reject'}
                    </button>
                  ))}
                  {review.startsWith(p.id) && <button onClick={() => setReview('')}>Cancel</button>}
                </div>
              </article>
            ))}
          </div>
          <div className="incident-box">
            <h2>Recent incidents</h2>
            {!jobs.length && <p>{loaded ? 'No incidents yet.' : 'Loading incidents…'}</p>}
            {jobs.slice(0, 10).map((j) => (
              <div className="job-line" key={j.id}>
                <strong>{j.title}</strong>
                <span>{j.status}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
