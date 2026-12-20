'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
const examples = [
  {
    title: 'Checkout health check failing after config rollout',
    service: 'checkout-gateway',
    action: 'Restore the connection pool limit and restart checkout.',
    risk: 'High',
    status: 'Awaiting review',
  },
  {
    title: 'Elevated p99 latency on retrieval worker',
    service: 'retrieval-index',
    action: 'Route 30% of reads to the warm replica.',
    risk: 'Medium',
    status: 'Awaiting review',
  },
  {
    title: 'Webhook retries backing up',
    service: 'billing-relay',
    action: '',
    risk: 'Medium',
    status: 'Investigating',
  },
  {
    title: 'Cache eviction lag',
    service: 'session-edge',
    action: '',
    risk: 'Low',
    status: 'Resolved',
  },
];
export function Practice({
  dashboard,
  login,
}: {
  dashboard: boolean;
  login: () => void;
}): JSX.Element {
  const [rows, update] = useState(examples);
  useEffect(() => {
    update(
      examples.map((r) => {
        const status = sessionStorage.getItem('nx.demo.' + r.service);
        return status === 'Resolved' || status === 'Rejected' ? { ...r, status } : r;
      })
    );
  }, []);
  function set(next: typeof examples): void {
    update(next);
    next.forEach((r) => sessionStorage.setItem('nx.demo.' + r.service, r.status));
  }
  const [query, search] = useState('');
  const [filter, choose] = useState('All');
  const [confirm, ask] = useState('');
  const pending = rows.filter((r) => r.status === 'Awaiting review');
  const visible = rows.filter(
    (r, i) =>
      (filter === 'All' ||
        (filter === 'Active'
          ? ['Investigating', 'Awaiting review'].includes(r.status)
          : filter === r.status)) &&
      [r.service, r.title, 'INC-' + (2481 - i)]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase())
  );
  return (
    <div className="incident-space">
      <div className="incident-title">
        <div>
          <small>Practice workspace · Simulated data</small>
          <h1>{dashboard ? 'Incident overview' : 'Approval requests'}</h1>
          <p>Review proposed fixes here or sign in to work with saved investigations.</p>
        </div>
        <div className="incident-actions">
          <button
            onClick={() => {
              set(examples);
              ask('');
              search('');
              choose('All');
            }}
          >
            Reset demo
          </button>
          <button className="primary-action" onClick={login}>
            Sign in {dashboard ? 'to create incident' : 'to review requests'} →
          </button>
        </div>
      </div>
      <div className="stats">
        {['Investigating', 'Awaiting review', 'Resolved', 'Rejected'].map((s) => (
          <div key={s}>
            {s}
            <strong>{rows.filter((r) => r.status === s).length}</strong>
          </div>
        ))}
      </div>
      <div className="queue">
        <div>
          <h2>Awaiting review</h2>
          {dashboard && <Link href="/approvals">Open full queue ›</Link>}
        </div>
        {!pending.length && <p role="status">All practice requests reviewed.</p>}
        {pending.map((r) => (
          <article key={r.service}>
            <div>
              <small>
                INC-{2481 - rows.indexOf(r)} · <b>{r.risk} risk</b>
              </small>
              <h3>{r.title}</h3>
              <p>{r.action}</p>
            </div>
            <div className="incident-actions">
              {['Approve', 'Reject'].map((decision) => {
                const key = r.service + decision;
                return (
                  <button
                    key={key}
                    className={decision === 'Approve' ? 'primary-action' : 'reject'}
                    onClick={() => {
                      if (confirm !== key) {
                        ask(key);
                        return;
                      }
                      set(
                        rows.map((item) =>
                          item === r
                            ? { ...r, status: decision === 'Approve' ? 'Resolved' : 'Rejected' }
                            : item
                        )
                      );
                      ask('');
                    }}
                  >
                    {confirm === key ? 'Confirm ' + decision.toLowerCase() : decision}
                  </button>
                );
              })}
              {confirm.startsWith(r.service) && <button onClick={() => ask('')}>Cancel</button>}
            </div>
          </article>
        ))}
      </div>
      <div className="incident-box">
        <h2>Recent incidents</h2>
        <input
          aria-label="Search incidents"
          placeholder="Search by incident or service"
          value={query}
          onChange={(e) => search((e.currentTarget as unknown as { value: string }).value)}
        />
        <div className="switches">
          {['All', 'Active', 'Resolved', 'Rejected'].map((f) => (
            <button key={f} aria-pressed={filter === f} onClick={() => choose(f)}>
              {f}
            </button>
          ))}
        </div>
        {visible.map((r) => (
          <div className="job-line" key={r.service}>
            <div>
              {r.title}
              <br />
              <small>
                INC-{2481 - rows.indexOf(r)} · {r.service}
              </small>
            </div>
            <strong>{r.status}</strong>
          </div>
        ))}
        {!visible.length && <p>No matching incidents.</p>}
      </div>
    </div>
  );
}
