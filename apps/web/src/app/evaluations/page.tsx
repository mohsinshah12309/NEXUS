/**
 * @nexus/web - Evaluations Route Page
 * Phase 41 & 42: Evaluation Center
 */

import type { EvalUiReportSummary } from '../../components/evaluations/eval-types';
import { EvaluationsDashboard } from '../../components/evaluations/EvaluationsDashboard';
import { NexusNavShell } from '../../components/layout/NexusNavShell';

export interface EvaluationsPageProps {
  readonly organizationName?: string | undefined;
  readonly report?: EvalUiReportSummary | undefined;
  readonly datasetCount?: number | undefined;
}

export default function EvaluationsPage({
  organizationName = 'NEXUS Organization',
  report,
  datasetCount = 52,
}: EvaluationsPageProps): JSX.Element {
  return (
    <NexusNavShell currentRoute="evaluations" organizationName={organizationName}>
      <EvaluationsDashboard
        organizationName={organizationName}
        report={report}
        datasetCount={datasetCount}
      />
    </NexusNavShell>
  );
}
