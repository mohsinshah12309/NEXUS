import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { ApplicationFailure } from '@temporalio/activity';
import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Worker, bundleWorkflowCode } from '@temporalio/worker';
import { expect, it } from 'vitest';

// Explicit opt-in: never use credentials or addresses loaded from .env.
it.runIf(process.env['NEXUS_LOCAL_TEMPORAL_TEST'] === '1')(
  'runs outcomes and retries on local Temporal and replays recorded history',
  async () => {
    const address = '127.0.0.1:7233';
    const namespace = 'default';
    const taskQueue = `nexus-phase72-${randomUUID()}`;
    const connection = await Connection.connect({ address });
    const native = await NativeConnection.connect({ address });
    try {
      const client = new Client({ connection, namespace });
      const workflowBundle = await bundleWorkflowCode({
        workflowsPath: path.resolve('apps/worker/src/workflows/incident-investigation.workflow.ts'),
      });
      let recoveryCalls = 0;
      const attempts = new Map<string, number>();
      const worker = await Worker.create({
        connection: native,
        namespace,
        taskQueue,
        workflowBundle,
        activities: {
          triageActivity: async (): Promise<{ stage: string }> => ({ stage: 'triage' }),
          investigateActivity: async (input: { title: string }): Promise<{ stage: string }> => {
            const attempt = (attempts.get(input.title) ?? 0) + 1;
            attempts.set(input.title, attempt);
            if (input.title === 'permanent')
              throw ApplicationFailure.nonRetryable('Denied', 'NexusPolicyDenied');
            if (input.title === 'transient' && attempt === 1) throw new Error('Temporary outage');
            return { stage: 'investigate' };
          },
          planRemediationActivity: async (): Promise<{ stage: string }> => ({
            stage: 'planRemediation',
          }),
          executeRemediationActivity: async (input: {
            title: string;
          }): Promise<{ executionResult: { status: string } }> => ({
            executionResult: { status: input.title === 'transient' ? 'completed' : input.title },
          }),
          verifyRecoveryActivity: async (): Promise<{ recoveryEvidence: { status: string } }> => {
            recoveryCalls += 1;
            return { recoveryEvidence: { status: 'healthy' } };
          },
        },
      });
      const histories = await worker.runUntil(async () => {
        const results = [];
        for (const status of ['completed', 'blocked', 'transient', 'permanent']) {
          const id = randomUUID();
          const handle = await client.workflow.start('IncidentInvestigationWorkflow', {
            workflowId: `phase72-${id}`,
            taskQueue,
            workflowExecutionTimeout: '30 seconds',
            args: [
              {
                executionId: id,
                incidentId: id,
                organizationId: 'local-test',
                title: status,
                description: 'Local integration fixture',
                severity: 'low',
                affectedServices: ['api'],
              },
            ],
          });
          if (status === 'permanent') {
            await expect(handle.result()).rejects.toThrow();
          } else {
            expect(((await handle.result()) as { status: string }).status).toBe(
              status === 'transient' ? 'completed' : status
            );
          }
          results.push(await handle.fetchHistory());
        }
        return results;
      });
      expect(recoveryCalls).toBe(2);
      expect(attempts.get('transient')).toBe(2);
      expect(attempts.get('permanent')).toBe(1);
      for (const history of histories) {
        await Worker.runReplayHistory({ workflowBundle }, history);
      }
    } finally {
      await native.close();
      await connection.close();
    }
  },
  90_000
);
