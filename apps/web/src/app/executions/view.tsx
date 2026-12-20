/**
 * @nexus/web - Execution Explorer Route Page
 * Phase 38: Execution Explorer API & UI
 */

import { ExecutionExplorer } from '../../components/executions/ExecutionExplorer';
import type {
  ExplorerExecutionItem,
  ExplorerStatsSummary,
} from '../../components/executions/explorer-types';
import { NexusNavShell } from '../../components/layout/NexusNavShell';

export interface ExecutionsExplorerPageProps {
  readonly query?: string | undefined;
  readonly page?: number | undefined;
  readonly limit?: number | undefined;
  readonly total?: number | undefined;
  readonly totalPages?: number | undefined;
  readonly stats?: ExplorerStatsSummary | undefined;
  readonly items?: readonly ExplorerExecutionItem[] | undefined;
}

export default function ExecutionsExplorerPage({
  query = '',
  page = 1,
  limit = 20,
  total = 0,
  totalPages = 1,
  stats = {
    organizationId: '00000000-0000-0000-0000-000000000000',
    totalExecutions: 0,
    completedCount: 0,
    failedCount: 0,
    runningCount: 0,
    pendingApprovalCount: 0,
    successRate: 0,
    averageDurationMs: 0,
    totalCostUsd: 0,
    averageCostUsd: 0,
    totalTokens: 0,
  },
  items = [],
}: ExecutionsExplorerPageProps): JSX.Element {
  return (
    <NexusNavShell currentRoute="executions">
      <ExecutionExplorer
        query={query}
        page={page}
        limit={limit}
        total={total}
        totalPages={totalPages}
        stats={stats}
        items={items}
      />
    </NexusNavShell>
  );
}
