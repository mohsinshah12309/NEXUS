/**
 * @nexus/web - Execution Replay Route Page
 * Phase 33: Time-Travel Debugging Timeline Route
 */

import type { ReplayUiTimeline } from '../../../../components/executions/replay-types';
import { ReplayTimeline } from '../../../../components/executions/ReplayTimeline';

export interface ExecutionReplayPageProps {
  readonly params: { readonly id: string };
  readonly replay?: ReplayUiTimeline | undefined;
}

export default function ExecutionReplayPage({
  params,
  replay,
}: ExecutionReplayPageProps): JSX.Element {
  const effectiveReplay: ReplayUiTimeline = replay ?? {
    executionId: params.id,
    organizationId: '00000000-0000-0000-0000-000000000000',
    workflowVersionId: '00000000-0000-0000-0000-000000000000',
    status: 'completed',
    deterministic: true,
    modifiesProductionData: false,
    initialState: {},
    finalState: {},
    failedStepIndex: null,
    totalSteps: 0,
    timeline: [],
  };

  return (
    <main>
      <ReplayTimeline replay={effectiveReplay} />
    </main>
  );
}
