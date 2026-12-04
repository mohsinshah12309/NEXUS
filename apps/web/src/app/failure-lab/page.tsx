/**
 * @nexus/web - Failure Lab Route (/failure-lab)
 * Phase 54: Failure Lab Chaos Injection UI
 */

import {
  FailureLabDashboard,
  type UiChaosExperimentItem,
} from '../../components/failure-lab/FailureLabDashboard';
import { NexusNavShell } from '../../components/layout/NexusNavShell';

const DEFAULT_CHAOS_RESULTS: readonly UiChaosExperimentItem[] = [
  {
    id: 'chaos-default-1',
    targetAgentId: 'triage-agent',
    scenario: 'llm_timeout',
    environment: 'staging',
    probability: 0.25,
    durationSeconds: 30,
    injectedCount: 4,
    handledCount: 4,
    recoveryTimeMs: 320,
    resilienceScorePct: 100,
    systemResponse:
      'Circuit-breaker fallback switched provider from Ollama to Groq without step loss.',
    createdAt: '2026-12-04T20:30:00.000Z',
  },
];

export default function FailureLabPage(): JSX.Element {
  return (
    <NexusNavShell currentRoute="failure-lab" organizationName="NEXUS Organization">
      <FailureLabDashboard
        organizationName="NEXUS Organization"
        initialResults={DEFAULT_CHAOS_RESULTS}
        environment="staging"
      />
    </NexusNavShell>
  );
}
