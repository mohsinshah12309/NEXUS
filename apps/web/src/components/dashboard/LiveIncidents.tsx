'use client';
import { useState, useEffect, useCallback } from 'react';

import type { OperationsDashboardMetrics } from './dashboard-types';
import { OperationsDashboard } from './OperationsDashboard';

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
    throw Error('Request failed (' + response.status + '). Check your sign-in and permissions.');
  return (await response.json()) as T;
}
export function LiveIncidents({ metrics }: { metrics?: OperationsDashboardMetrics }): JSX.Element {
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
    setJobs(j.items);
    setPending(p.items);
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
  return (
    <>
      <section
        style={{
          padding: '1.25rem',
          border: '1px solid #64748b',
          borderRadius: 12,
          marginBottom: '1rem',
          overflowWrap: 'anywhere',
        }}
      >
        <h2>Live incident investigations</h2>
        <p>
          Temporal runs against an isolated test service. Approval only restores that fixture. No
          production changes.
        </p>
        <p role="status">{notice}</p>
        {!token ? (
          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              const data = (
                ev.currentTarget as unknown as { elements: Record<string, { value: string }> }
              ).elements;
              perform(async () => {
                const session = await request<{ accessToken: string }>('auth/login', '', {
                  email: data['email']?.value,
                  password: data['password']?.value,
                });
                sessionStorage.setItem('nexus.dashboard', session.accessToken);
                setToken(session.accessToken);
              });
            }}
            style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}
          >
            <input
              type="email"
              name="email"
              required
              aria-label="Email"
              placeholder="Email"
              autoComplete="username"
            />
            <input
              type="password"
              name="password"
              required
              aria-label="Password"
              placeholder="Password"
              autoComplete="current-password"
            />
            <button disabled={busy}>Sign in to incidents</button>
          </form>
        ) : (
          <>
            <button
              onClick={() => {
                sessionStorage.removeItem('nexus.dashboard');
                setToken('');
                setPending([]);
                setJobs([]);
              }}
            >
              Sign out
            </button>{' '}
            ·{' '}
            <button disabled={busy} onClick={() => perform(reload)}>
              Refresh
            </button>
            <h3>Awaiting review ({pending.length})</h3>
            {pending.map((p) => (
              <article key={p.id} style={{ padding: 16, borderLeft: '3px solid #eab308' }}>
                <strong>{p.action}</strong>
                <p>{p.reason}</p>
                <p>
                  {p.context.system} · {p.incidentId}
                </p>
                {p.context.evidence.map((v, i) => (
                  <p key={i}>{v}</p>
                ))}
                <p>Expires {new Date(p.expiresAt).toLocaleString()}</p>
                {(['approve', 'reject'] as const).map((decision) => (
                  <button
                    key={decision}
                    style={{ marginRight: 14, padding: 10 }}
                    disabled={busy}
                    onClick={() => {
                      if (
                        (globalThis as unknown as { confirm(message: string): boolean }).confirm(
                          decision + ' ' + p.action + '?'
                        ) === true
                      )
                        perform(async () => {
                          await request('approvals/' + p.id + '/decision', token, { decision });
                          setNotice('Decision recorded. Waiting for workflow status.');
                          await reload();
                        });
                    }}
                  >
                    {decision === 'approve' ? 'Approve' : 'Reject'}
                  </button>
                ))}
              </article>
            ))}
            <h3>Recent incidents</h3>
            {jobs.slice(0, 10).map((j) => (
              <p key={j.id}>
                <strong>{j.title}</strong> · {j.status} ·{' '}
                {j.temporalRunId ??
                  (j.workflowTriggerStatus === 'triggered' ? 'queued' : j.workflowTriggerStatus)}
              </p>
            ))}
          </>
        )}
      </section>
      {metrics !== undefined && (
        <>
          <p>Sample performance charts · Incident submissions are live</p>
          <OperationsDashboard
            organizationName="NEXUS"
            initialMetrics={metrics}
            onCreateIncident={async (input) => {
              if (!token) throw Error('Sign in to submit an incident.');
              const job = await request<Incident>('incidents', token, {
                ...input,
                autoApprove: true,
                affectedServices: ['fixture'],
                metadata: { dashboardRelay: true },
              });
              if (job.workflowTriggerStatus !== 'triggered')
                throw Error('Incident saved but investigation did not start.');
              await reload().catch(() => setNotice('Incident saved. Refresh for updates.'));
            }}
          />
        </>
      )}
    </>
  );
}
