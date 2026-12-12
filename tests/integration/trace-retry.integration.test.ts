import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Worker, bundleWorkflowCode } from '@temporalio/worker';
import { expect, it } from 'vitest';

import { Observability, TraceStore } from '@nexus/observability';

import { createIncidentActivities } from '../../apps/worker/src/activities/incident.activities';

it.runIf(process.env['NEXUS_LOCAL_TEMPORAL_TEST'] === '1')(
  'retains the API trace across a live Temporal activity retry',
  async () => {
    const connection = await Connection.connect({ address: '127.0.0.1:7233' });
    const native = await NativeConnection.connect({ address: '127.0.0.1:7233' });
    try {
      const store = new TraceStore();
      let attempts = 0;
      const activities = createIncidentActivities({
        observability: new Observability({ traceStore: store }),
        recoveryVerifier: async () => {
          attempts += 1;
          if (attempts === 1) throw new Error('Injected temporary evidence outage');
          return { status: 'healthy', checks: [{ service: 'api', status: 'healthy' }] };
        },
      });
      const workflowBundle = await bundleWorkflowCode({
        workflowsPath: path.resolve('tests/integration/fixtures/trace-retry.workflow.ts'),
      });
      const taskQueue = `phase80-${randomUUID()}`;
      const worker = await Worker.create({
        connection: native,
        namespace: 'default',
        taskQueue,
        workflowBundle,
        activities,
      });
      const client = new Client({ connection, namespace: 'default' });
      const input = {
        executionId: randomUUID(),
        incidentId: 'incident',
        organizationId: 'org',
        title: 'test',
        description: 'test',
        severity: 'low',
        affectedServices: ['api'],
        traceHeaders: { traceparent: '00-11111111111111111111111111111111-2222222222222222-01' },
      };
      await worker.runUntil(async () => {
        await client.workflow.execute('traceRetryWorkflow', {
          workflowId: taskQueue,
          taskQueue,
          workflowExecutionTimeout: '20 seconds',
          args: [input],
        });
      });
      const spans = store.getSpansByExecutionId(input.executionId);
      expect(attempts).toBe(2);
      expect(spans).toHaveLength(2);
      expect(spans.map((span) => span.attributes['temporal.activity.attempt']).sort()).toEqual([
        1, 2,
      ]);
      expect(
        spans.every(
          (span) =>
            span.traceId === '11111111111111111111111111111111' &&
            span.parentSpanId === '2222222222222222'
        )
      ).toBe(true);
      expect(new Set(spans.map((span) => span.spanId)).size).toBe(2);
      expect(
        spans.find((span) => span.attributes['temporal.activity.attempt'] === 2)?.events
      ).toContainEqual(expect.objectContaining({ name: 'retry' }));
    } finally {
      await native.close();
      await connection.close();
    }
  },
  45000
);
