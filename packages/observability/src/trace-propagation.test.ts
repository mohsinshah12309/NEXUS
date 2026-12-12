import { describe, expect, it } from 'vitest';

import {
  Observability,
  TraceStore,
  extractW3CTraceparentFromHeaders,
  initializeNexusOpenTelemetry,
  injectW3CTraceHeaders,
  parseTraceparentHeader,
} from './index';

describe('Phase 80 cross-instance trace propagation', () => {
  it('links worker, agent and tool spans even without a global SDK', async () => {
    const store = new TraceStore();
    const worker = new Observability({ traceStore: store });
    const agent = new Observability({ traceStore: store });
    const tool = new Observability({ traceStore: store });
    const parent = '00-11111111111111111111111111111111-2222222222222222-01';
    const root = await worker.withExecutionSpan(
      'agent.invoke',
      { traceparent: parent, organizationId: 'org', executionId: 'exec' },
      async () => {
        return agent.withAgentSpan('agent.investigate', { agentId: 'agent' }, async () =>
          tool.withExecutionSpan('tool.call', { toolId: 'logs' }, async (span) => {
            expect(injectW3CTraceHeaders()['traceparent']).toBe(span.traceparent);
            return 'evidence';
          })
        );
      }
    );
    const records = store.getSpansByExecutionId('exec', 'org');
    expect(records).toHaveLength(3);
    const agentRecord = records.find((span) => span.name === 'agent.investigate');
    const toolRecord = records.find((span) => span.name === 'tool.call');
    expect(new Set(records.map((span) => span.traceId))).toEqual(
      new Set(['11111111111111111111111111111111'])
    );
    expect(agentRecord?.parentSpanId).toBe(root.span.id);
    expect(toolRecord?.parentSpanId).toBe(agentRecord?.spanId);
    expect(worker.getActiveContext()).toBeUndefined();
    expect(agent.getActiveContext()).toBeUndefined();
  });
  it('isolates concurrent contexts and records failures under their original parent', async () => {
    const store = new TraceStore();
    const obs = new Observability({ traceStore: store });
    await Promise.all(
      ['a', 'b'].map(async (tenant) => {
        await expect(
          obs.withExecutionSpan(
            'workflow.start',
            { organizationId: tenant, executionId: tenant },
            async () => {
              await Promise.resolve();
              expect(new Observability().getActiveContext()?.organizationId).toBe(tenant);
              throw new Error('fixture failure');
            }
          )
        ).rejects.toThrow('fixture failure');
      })
    );
    const a = store.getSpansByExecutionId('a', 'a');
    const b = store.getSpansByExecutionId('b', 'b');
    expect(a[0]?.status).toBe('ERROR');
    expect(a[0]?.traceId).not.toBe(b[0]?.traceId);
    expect(obs.getActiveContext()).toBeUndefined();
  });
  it('rejects invalid zero IDs and preserves the unsampled flag', () => {
    expect(
      parseTraceparentHeader('00-00000000000000000000000000000000-2222222222222222-01')
    ).toBeUndefined();
    expect(
      parseTraceparentHeader('00-11111111111111111111111111111111-0000000000000000-01')
    ).toBeUndefined();
    const parent = '00-11111111111111111111111111111111-2222222222222222-00';
    expect(extractW3CTraceparentFromHeaders({ traceparent: parent })).toBe(parent);
  });
  it('exports the same trace IDs recorded locally through the real OpenTelemetry SDK', async () => {
    const telemetry = initializeNexusOpenTelemetry({
      exporterMode: 'console',
      silentConsole: true,
    });
    try {
      const store = new TraceStore();
      const outer = new Observability({ traceStore: store });
      await outer.withExecutionSpan(
        'workflow.start',
        {
          executionId: 'sdk',
          organizationId: 'org',
          traceparent: '00-11111111111111111111111111111111-2222222222222222-01',
        },
        () =>
          new Observability({ traceStore: store }).withAgentSpan(
            'agent.invoke',
            {},
            async () => 'done'
          )
      );
      await telemetry.forceFlush();
      const exported = telemetry.consoleExporter?.exportedSpans ?? [];
      const records = store.getSpansByExecutionId('sdk');
      expect(records).toHaveLength(2);
      for (const record of records)
        expect(exported).toContainEqual(
          expect.objectContaining({ spanId: record.spanId, traceId: record.traceId })
        );
    } finally {
      await telemetry.shutdown();
    }
  });
});
