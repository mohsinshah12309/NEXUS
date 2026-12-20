/**
 * @nexus/web - Releases & Readiness Route Page
 * Phase 45, 46 & 47: Readiness Scorecard, Release Pipeline & Versioning Console
 */

import { NexusNavShell } from '../../components/layout/NexusNavShell';
import { ReadinessScorecardPanel } from '../../components/releases/ReadinessScorecardPanel';
import type { UiReadinessScorecard } from '../../components/releases/release-types';

const DEFAULT_SCORECARD: UiReadinessScorecard = {
  agentId: '00000000-0000-0000-0000-000000000000',
  agentName: 'Incident Investigation Agent',
  status: 'not_ready',
  readinessScore: 0,
  minimumScoreThreshold: 80,
  highRiskBlocked: false,
  categoryScores: { tests: 0, eval: 0, security: 0, ops: 0 },
  checklist: [],
  blockers: ['Pending evaluation run'],
};

export interface ReleasesPageProps {
  readonly organizationName?: string | undefined;
  readonly scorecard?: UiReadinessScorecard | undefined;
}

export default function ReleasesPage({
  organizationName = 'NEXUS Organization',
  scorecard = DEFAULT_SCORECARD,
}: ReleasesPageProps): JSX.Element {
  return (
    <NexusNavShell currentRoute="releases" organizationName={organizationName}>
      <ReadinessScorecardPanel scorecard={scorecard} />
    </NexusNavShell>
  );
}
