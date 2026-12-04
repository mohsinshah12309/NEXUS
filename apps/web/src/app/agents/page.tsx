/**
 * @nexus/web - Agents Route (/agents)
 * Phase 49: Frontend Next.js Initialization
 */

import { AgentsDirectory, type UiAgentSummary } from '../../components/agents/AgentsDirectory';
import { NexusNavShell } from '../../components/layout/NexusNavShell';

const DEFAULT_AGENTS: readonly UiAgentSummary[] = [
  {
    id: 'agent-triage-default',
    name: 'Triage Agent',
    status: 'production',
    version: 3,
    modelName: 'llama3-8b-8192',
    budgetLimit: 25,
    readinessScore: 96,
  },
  {
    id: 'agent-investigate-default',
    name: 'Investigation Agent',
    status: 'staging',
    version: 2,
    modelName: 'llama3.1:8b',
    budgetLimit: 15,
    readinessScore: 88,
  },
];

export default function AgentsPage(): JSX.Element {
  return (
    <NexusNavShell currentRoute="agents">
      <AgentsDirectory organizationName="NEXUS Organization" agents={DEFAULT_AGENTS} />
    </NexusNavShell>
  );
}
