'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { SceneIntro } from '../layout/Studio';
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
  {
    title: 'Evaluation token limit warning',
    service: 'eval-pipeline',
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
      {!dashboard && (
        <SceneIntro route="approvals">
          <h1>Approval requests</h1>
        </SceneIntro>
      )}
      <div className="incident-title">
        <div>
          <small>Practice workspace · Simulated data</small>
          {dashboard && <h1>Incident overview</h1>}
          <p>
            Track investigations, verify root-cause evidence and approve proposed fixes before
            agents make changes.
          </p>
          {dashboard && (
            <p>
              <a href="https://github.com/mohsinshah12309/NEXUS/blob/master/docs/showcase-verification.md">
                See the verified recovery run
              </a>
            </p>
          )}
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
            ↻ Reset demo
          </button>
          <button className="primary-action" title="Sign in to continue" onClick={login}>
            {dashboard ? '+ New incident' : 'Sign in to review'}
          </button>
        </div>
      </div>
      <div className="stats">
        {['Investigating', 'Awaiting review', 'Resolved', 'Rejected'].map((s) => (
          <div key={s}>
            {s === 'Investigating' ? 'In progress' : s}
            <strong>{rows.filter((r) => r.status === s).length}</strong>
            <span>
              {
                {
                  Investigating: 'Active agent runs',
                  'Awaiting review': 'Two-step confirmation',
                  Resolved: 'Practice recoveries',
                  Rejected: 'Changes declined',
                }[s]
              }
            </span>
          </div>
        ))}
      </div>
      <div className="queue">
        <div>
          <div>
            <h2>Awaiting review</h2>
            <span>Changes stay paused until a reviewer confirms the action.</span>
          </div>
          {dashboard && <Link href="/approvals">Open full queue ›</Link>}
        </div>
        {!pending.length && <p role="status">All practice requests reviewed.</p>}
        {pending.map((r) => (
          <article key={r.service}>
            <div>
              <small>
                APR-{904 - rows.indexOf(r)} · INC-{2481 - rows.indexOf(r)} · <b>{r.risk} risk</b>
              </small>
              <h3>{r.title}</h3>
              <p>Proposed action: {r.action}</p>
              <span>
                {r.service === 'checkout-gateway'
                  ? 'Restore the simulated service after repeated connection failures.'
                  : 'Reduce the load on the primary index while it is compacting.'}
              </span>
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
        <div className="incident-table">
          <table>
            <thead>
              <tr>
                <th>Incident</th>
                <th>Service</th>
                <th>Risk</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.service}>
                  <th scope="row">
                    {r.title}
                    <small>INC-{2481 - rows.indexOf(r)}</small>
                  </th>
                  <td data-label="Service">{r.service}</td>
                  <td data-label="Risk">{r.risk}</td>
                  <td data-label="Status">
                    <span data-status={r.status}>{r.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!visible.length && <p>No matching incidents.</p>}
      </div>
    </div>
  );
}
