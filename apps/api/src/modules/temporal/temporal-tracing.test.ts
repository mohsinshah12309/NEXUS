import { describe, expect, it, vi } from 'vitest';

import { getGlobalTraceStore } from '@nexus/observability';
import { PostgresQuotaStore } from '@nexus/shared';

import type { DatabaseService } from '../../database/database.service';

const mocks = vi.hoisted(() => ({
  start: vi.fn().mockResolvedValue({ workflowId: 'wf', firstExecutionRunId: 'run' }),
}));
vi.mock('@temporalio/client', () => ({
  Connection: {
    connect: vi
      .fn()
      .mockResolvedValue({ workflowService: { describeNamespace: vi.fn().mockResolvedValue({}) } }),
  },
  Client: class {
    workflow = { start: mocks.start };
  },
}));

import { TemporalService } from './temporal.service';

describe('API to Temporal trace payload', () => {
  it('starts a child span and forwards its context in the durable workflow input', async () => {
    const parent = '00-11111111111111111111111111111111-2222222222222222-01';
    const quota = vi.spyOn(PostgresQuotaStore.prototype, 'reserve').mockResolvedValue(undefined);
    await new TemporalService({
      getClient: () => ({ pool: {} }),
    } as unknown as DatabaseService).startIncidentInvestigationWorkflow(
      {
        executionId: 'trace-api',
        agentId: 'bound-agent',
        organizationId: 'org',
        incidentId: 'incident',
        title: 'test',
        description: 'test',
        severity: 'low',
        affectedServices: ['api'],
        traceHeaders: { traceparent: parent },
      },
      true
    );
    const request = mocks.start.mock.calls[0]?.[1] as {
      args: [{ traceHeaders: { traceparent: string }; agentId: string }];
      workflowIdReusePolicy: string;
    };
    expect(quota).toHaveBeenCalledWith('org', 'execution:trace-api', 'executions', 1);
    quota.mockRestore();
    expect(request.workflowIdReusePolicy).toBe('REJECT_DUPLICATE');
    expect(request.args[0].agentId).toBe('bound-agent');
    const span = getGlobalTraceStore().getSpansByExecutionId('trace-api')[0];
    expect(span?.parentSpanId).toBe('2222222222222222');
    expect(request.args[0].traceHeaders.traceparent).toBe(
      `00-11111111111111111111111111111111-${span?.spanId}-01`
    );
  });
});
