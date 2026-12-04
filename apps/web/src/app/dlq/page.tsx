/**
 * @nexus/web - Dead Letter Queue Route Page
 * Phase 35: Dead Letter Queue Console Route
 */

import type { DlqUiEntry, DlqUiMetrics } from '../../components/dlq/dlq-types';
import { DlqDashboard } from '../../components/dlq/DlqDashboard';

export interface DlqPageProps {
  readonly organizationName?: string | undefined;
  readonly entries?: readonly DlqUiEntry[] | undefined;
  readonly metrics?: DlqUiMetrics | undefined;
}

export default function DlqPage({
  organizationName = 'NEXUS Organization',
  entries = [],
  metrics = {
    organizationId: '00000000-0000-0000-0000-000000000000',
    totalEntries: 0,
    pendingCount: 0,
    alertThreshold: 5,
    alertTriggered: false,
    byAgent: [],
    byTool: [],
    byErrorType: [],
  },
}: DlqPageProps): JSX.Element {
  return (
    <main>
      <DlqDashboard organizationName={organizationName} entries={entries} metrics={metrics} />
    </main>
  );
}
