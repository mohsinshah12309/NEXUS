import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import DlqPage from '../../app/dlq/page';

import { DlqDashboard } from './DlqDashboard';

describe('Phase 35 Dead Letter Queue UI unit tests', () => {
  it('renders failed executions list, error breakdown metrics, threshold alert banner, and retry/abort/escalate/export controls', () => {
    const html = renderToStaticMarkup(
      <DlqDashboard
        organizationName="Acme Reliability"
        entries={[
          {
            id: 'dlq-1',
            organizationId: 'org-1',
            executionId: 'exec-dead-1',
            agentId: 'agent-exec-1',
            toolId: 'rollback-deployment',
            errorType: 'max_retries_exhausted',
            failureReason: '5/5 deployment rollback retries timed out',
            failedAt: '2026-12-04T15:00:00.000Z',
            retryCount: 5,
            maxRetries: 5,
            resolutionStatus: 'pending',
            escalatedTo: null,
            resolutionNotes: null,
          },
        ]}
        metrics={{
          organizationId: 'org-1',
          totalEntries: 6,
          pendingCount: 6,
          alertThreshold: 5,
          alertTriggered: true,
          byAgent: [{ key: 'agent-exec-1', count: 6, failureShare: 1 }],
          byTool: [{ key: 'rollback-deployment', count: 6, failureShare: 1 }],
          byErrorType: [{ key: 'max_retries_exhausted', count: 6, failureShare: 1 }],
        }}
      />
    );

    expect(html).toContain('<h1>Failed jobs</h1><small>Acme Reliability</small>');
    expect(html).toContain('Org Admin Alert: Pending DLQ queue (6) exceeds threshold (5)');
    expect(html).toContain('Execution exec-dead-1');
    expect(html).toContain('5/5 deployment rollback retries timed out');
    expect(html).toContain('Retry');
    expect(html).toContain('Escalate');
    expect(html).toContain('Abort');
    expect(html).toContain('Download CSV');

    const emptyPage = renderToStaticMarkup(<DlqPage />);
    expect(emptyPage).toContain('No executions in Dead Letter Queue.');
  });
});
