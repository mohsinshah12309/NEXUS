/**
 * @nexus/web - Home Page
 * Phase 2: Strict TypeScript Configuration
 * Demonstrates explicit types in React components.
 */

import type { AgentStatus } from '@nexus/shared';

interface HomePageProps {
  readonly agentCount: number;
  readonly status: AgentStatus;
}

export default function HomePage({ agentCount, status }: HomePageProps): JSX.Element {
  return (
    <main>
      <h1>NEXUS Operations Dashboard</h1>
      <p>Active Agents: {agentCount}</p>
      <p>System Status: {status}</p>
    </main>
  );
}
