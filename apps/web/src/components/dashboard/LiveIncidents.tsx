'use client';
import { useState, useEffect, useCallback } from 'react';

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
  if (!response.ok)
    throw Error(
      response.status === 401
        ? 'Check your email and password, then sign in again.'
        : response.status === 403
          ? 'You do not have permission to do that.'
          : 'We could not complete your request. Please try again.'
    );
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
    const refresh = (): void => {
      void reload().catch(() => setNotice('Unable to refresh. Check access or sign in again.'));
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
  const fields = (form: unknown): Record<string, { value: string }> =>
    (form as { elements: Record<string, { value: string }> }).elements;
  return (
    <div className="incident-space">
      <div className="incident-title">
        <div>
          <h1>{dashboard ? 'Incident overview' : 'Approval requests'}</h1>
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
              perform(async () => {
                const session = await request<{ accessToken: string }>('auth/login', '', {
                  email: data['email']?.value,
                  password: data['password']?.value,
                });
                sessionStorage.setItem('nexus.dashboard', session.accessToken);
                setToken(session.accessToken);
              });
            }}
          >
            <h2>Sign in</h2>
            <p>Use your workspace account to continue.</p>
            <label>
              Email address
              <input
                required
                name="email"
                type="email"
                autoComplete="username"
                placeholder="you@company.com"
              />
            </label>
            <label>
              Password
              <input
                required
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="Enter your password"
              />
            </label>
            <button type="submit" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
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
