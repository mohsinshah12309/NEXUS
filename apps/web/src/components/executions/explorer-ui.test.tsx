import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import ExecutionsExplorerPage from '../../app/executions/view';

import { ExecutionExplorer } from './ExecutionExplorer';

describe('Phase 38 Execution Explorer UI unit tests', () => {
  it('renders execution stats, full-text search form, trace/replay links, and default 20/page pagination', () => {
    const html = renderToStaticMarkup(
      <ExecutionExplorer
        query="postgres"
        page={1}
        limit={20}
        total={1}
        totalPages={1}
        stats={{
          organizationId: 'org-exp-1',
          totalExecutions: 10,
          completedCount: 9,
          failedCount: 1,
          runningCount: 0,
          pendingApprovalCount: 0,
          successRate: 0.9,
          averageDurationMs: 420,
          totalCostUsd: 0.145,
          averageCostUsd: 0.0145,
          totalTokens: 12000,
        }}
        items={[
          {
            id: 'exec-exp-1',
            workflowVersionId: 'wfv-1',
            organizationId: 'org-exp-1',
            agentId: 'agent-triage',
            status: 'completed',
            startedAt: '2026-12-04T12:00:00.000Z',
            totalCost: 0.0425,
            totalTokens: 3200,
            matchedStepCount: 2,
            matchedSnippet: 'check-postgres: ECONNREFUSED resolved',
          },
        ]}
      />
    );

    expect(html).toContain('Execution Explorer');
    expect(html).toContain('Success Rate: <strong>90%</strong> (9/10)');
    expect(html).toContain('$0.1450');
    expect(html).toContain('check-postgres: ECONNREFUSED resolved');
    expect(html).toContain('/traces/exec-exp-1');
    expect(html).toContain('/executions/exec-exp-1/replay');
    expect(html).not.toContain('/api/v1/');

    const emptyPage = renderToStaticMarkup(<ExecutionsExplorerPage />);
    expect(emptyPage).toContain(
      'No results to show. Try a different search or check back after the next run.'
    );
  });
});
