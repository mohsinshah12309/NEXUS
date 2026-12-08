'use client';

/**
 * @nexus/web - Agents Directory & Workflow Topology View
 * Phase 49: Agent roster, parallel multi-agent team bus, and durable Temporal workflow graph
 */

import { useEffect, useRef, useState } from 'react';

import {
  NexusBadge,
  NexusButton,
  NexusCard,
  WorkflowDagCanvas,
  type WorkflowDagEdge,
  type WorkflowDagNode,
} from '../ui/primitives';

export interface UiAgentSummary {
  readonly id: string;
  readonly name: string;
  readonly status: 'draft' | 'staging' | 'production';
  readonly version: number;
  readonly modelName: string;
  readonly budgetLimit: number;
  readonly readinessScore?: number | undefined;
}

export interface AgentsDirectoryProps {
  readonly organizationName: string;
  readonly agents: readonly UiAgentSummary[];
}

const DEFAULT_WORKFLOW_NODES: readonly WorkflowDagNode[] = [
  { id: 'trigger', label: 'Incident Webhook', role: 'trigger', x: 20, y: 74 },
  { id: 'triage', label: 'Triage Agent', role: 'agent', x: 252, y: 74 },
  { id: 'investigate', label: 'Investigation Agent', role: 'agent', x: 488, y: 20 },
  { id: 'approval', label: 'HITL Approval Gate', role: 'approval', x: 488, y: 126 },
  { id: 'remediate', label: 'Execute & Compensate', role: 'tool', x: 724, y: 74 },
];

const DEFAULT_WORKFLOW_EDGES: readonly WorkflowDagEdge[] = [
  { id: 'e1', source: 'trigger', target: 'triage', label: 'classify' },
  { id: 'e2', source: 'triage', target: 'investigate', label: 'RCA' },
  { id: 'e3', source: 'triage', target: 'approval', label: 'high-risk' },
  { id: 'e4', source: 'investigate', target: 'remediate', label: 'plan' },
  { id: 'e5', source: 'approval', target: 'remediate', label: 'signed' },
];

export function AgentsDirectory({ organizationName, agents }: AgentsDirectoryProps): JSX.Element {
  const [teamPreviewState, setTeamPreviewState] = useState<'idle' | 'working' | 'confirmed'>(
    'idle'
  );
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return (): void => {
      if (previewTimerRef.current !== null) {
        clearTimeout(previewTimerRef.current);
      }
    };
  }, []);

  const handlePreviewSync = (): void => {
    if (previewTimerRef.current !== null) {
      clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    setTeamPreviewState('confirmed');
    previewTimerRef.current = setTimeout(() => {
      setTeamPreviewState('idle');
      previewTimerRef.current = null;
    }, 2200);
  };

  return (
    <section aria-label="Agents Directory" style={{ display: 'grid', gap: '1.25rem' }}>
      <header>
        <h1>Agents &amp; Workflows — {organizationName}</h1>
        <p className="nx-muted">
          Easy-to-follow autonomous agents working in parallel and sharing verified context across
          durable Temporal workflows.
        </p>
      </header>

      <NexusCard
        title="Parallel Multi-Agent Team Collaboration"
        subtitle="TriageAgent and InvestigationAgent run together and share messages via AgentTeamBus before remediation planning"
        maskReveal
        focused={teamPreviewState === 'confirmed' ? true : undefined}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(15rem, 1fr))',
            gap: '0.85rem',
            marginBottom: '1rem',
          }}
        >
          <div>
            <p style={{ margin: '0 0 0.25rem', fontWeight: 600 }}>
              1. Parallel Intake <NexusBadge variant="info">Promise.all</NexusBadge>
            </p>
            <p className="nx-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              Triage &amp; Investigation launch side-by-side in Round 1 for faster incident
              response.
            </p>
          </div>
          <div>
            <p style={{ margin: '0 0 0.25rem', fontWeight: 600 }}>
              2. Peer Message Bus <NexusBadge variant="success">AgentTeamBus</NexusBadge>
            </p>
            <p className="nx-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              Agents exchange typed hypotheses, evidence, and critiques strictly inside your tenant.
            </p>
          </div>
          <div>
            <p style={{ margin: '0 0 0.25rem', fontWeight: 600 }}>
              3. Human-Safe Plan <NexusBadge variant="neutral">HITL Gate</NexusBadge>
            </p>
            <p className="nx-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              RemediationPlanner merges team messages and waits for your approval before high-risk
              actions.
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.85rem' }}>
          <NexusButton
            type="button"
            variant="primary"
            confirmState={teamPreviewState}
            confirmLabel="Team Synced (2 Parallel Rounds)"
            frequency="low"
            onClick={handlePreviewSync}
          >
            Preview Parallel Team Sync
          </NexusButton>
          {teamPreviewState === 'confirmed' ? (
            <span
              role="status"
              aria-live="polite"
              className="nx-muted"
              style={{ fontSize: '0.86rem' }}
            >
              TriageAgent → InvestigationAgent → RemediationPlanner synchronized across tenant bus.
            </span>
          ) : null}
        </div>
      </NexusCard>

      <WorkflowDagCanvas
        title="Incident Resolution Workflow Topology"
        nodes={DEFAULT_WORKFLOW_NODES}
        edges={DEFAULT_WORKFLOW_EDGES}
      />

      <NexusCard title={`Registered Agents (${agents.length})`}>
        {agents.length === 0 ? (
          <p>No agents configured yet. Create a draft agent via POST /api/v1/agents.</p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="agents-table-caption"
            className="nexus-table-region nexus-responsive-table"
          >
            <table>
              <caption id="agents-table-caption">
                Organization agent versions, environments, models, and readiness
              </caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Environment</th>
                  <th scope="col">Version</th>
                  <th scope="col">Model</th>
                  <th scope="col">Budget Cap</th>
                  <th scope="col">Readiness</th>
                </tr>
              </thead>
              <tbody>
                {agents.map((agent) => (
                  <tr key={agent.id}>
                    <th scope="row">{agent.name}</th>
                    <td data-label="Environment">
                      <NexusBadge
                        variant={
                          agent.status === 'production'
                            ? 'success'
                            : agent.status === 'staging'
                              ? 'info'
                              : 'neutral'
                        }
                      >
                        {agent.status}
                      </NexusBadge>
                    </td>
                    <td data-label="Version">v{agent.version}</td>
                    <td data-label="Model">{agent.modelName}</td>
                    <td data-label="Budget Cap">${agent.budgetLimit.toFixed(2)}</td>
                    <td data-label="Readiness">
                      {agent.readinessScore !== undefined
                        ? `${agent.readinessScore}/100`
                        : 'Pending'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </NexusCard>
    </section>
  );
}
