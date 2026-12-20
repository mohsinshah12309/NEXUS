'use client';
import { useRef, useState, useEffect, useCallback } from 'react';

import { takeDashboard, type Incident, type Approval } from '../auth/dashboard-handoff';
import { LoginForm } from '../auth/LoginForm';
import { SceneIntro } from '../layout/Studio';

import { Practice } from './Practice';

class RequestFailure extends Error {
  constructor(readonly status: number) {
    super(status === 403 ? 'Your role does not allow this action.' : 'Please try again shortly.');
  }
}
async function request<T>(path: string, token: string, body?: unknown): Promise<T> {
  const response = await fetch('/api/v1/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(body === undefined ? 12000 : 90000),
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new RequestFailure(response.status);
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

  const [login, showLogin] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [creating, setCreating] = useState(false);
  const [review, setReview] = useState('');
  const [sync, setSync] = useState('');
  const generation = useRef(0);
  const reset = useCallback((expired: boolean) => {
    generation.current++;
    sessionStorage.removeItem('nexus.dashboard');
    setToken('');
    setPending([]);
    setJobs([]);
    setLoaded(false);
    setReview('');
    setNotice('');
    setSync('');
    setCreating(false);
    showLogin(expired);
  }, []);
  const reload = useCallback(async () => {
    if (sessionStorage.getItem('nexus.dashboard') !== token) return;
    const id = ++generation.current;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const [j, p] = await Promise.all([
          request<{ items: Incident[] }>('incidents', token),
          request<{ items: Approval[] }>('approvals/pending', token),
        ]);
        if (id !== generation.current) return;
        if (!Array.isArray(j.items) || !Array.isArray(p.items)) throw new Error();
        setJobs(j.items);
        setPending(p.items);
        setLoaded(true);
        setSync('');
        return;
      } catch (err) {
        if (id !== generation.current) return;
        const status = err instanceof RequestFailure ? err.status : 0;
        if (status === 401) {
          reset(true);
          return;
        }
        if (status === 403) {
          setJobs([]);
          setPending([]);
          setLoaded(false);
          setSync('Workspace access is restricted.');
          return;
        }
        if (attempt === 0 && (!status || status >= 500 || status === 408)) {
          await new Promise<void>((resolve) => setTimeout(resolve, 350));
          if (id !== generation.current) return;
          continue;
        }
        setSync('Updates paused. Retrying automatically.');
        return;
      }
    }
  }, [token, reset]);
  useEffect(() => {
    if (!token) return;
    let fetching = false;
    const refresh = (): void => {
      const browser = globalThis as { document?: { hidden?: boolean } };
      if (fetching || browser.document?.hidden === true) return;
      fetching = true;
      void reload().finally(() => {
        fetching = false;
      });
    };
    const snapshot = takeDashboard(token);
    if (snapshot) {
      setJobs(snapshot.jobs);
      setPending(snapshot.pending);
      setLoaded(true);
      setSync('');
    } else refresh();
    const timer = setInterval(refresh, 15000);
    return (): void => {
      clearInterval(timer);
      generation.current++;
    };
  }, [token, reload]);
  function perform(fn: () => Promise<void>): void {
    setBusy(true);
    setNotice('');
    void fn()
      .catch((err: unknown) =>
        err instanceof RequestFailure && err.status === 401
          ? reset(true)
          : setNotice(
              err instanceof RequestFailure ? err.message : 'Check your connection and try again.'
            )
      )
      .finally(() => setBusy(false));
  }
  if (!token && !login) return <Practice dashboard={dashboard} login={() => showLogin(true)} />;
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
            <button onClick={() => reset(false)}>Sign out</button>
          </div>
        )}
      </div>
      {!token && <button onClick={() => showLogin(false)}>← Back to practice</button>}
      {slow && busy && (
        <p role="status">The service is starting up. Keep this page open while we wait.</p>
      )}
      {sync && <small aria-live="polite">{sync}</small>}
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
          <LoginForm onSignedIn={setToken} />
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
                {typeof j.executionId === 'string' && j.workflowTriggerStatus === 'triggered' ? (
                  <a href={'/traces/' + encodeURIComponent(j.executionId)}>Trace and usage</a>
                ) : null}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
