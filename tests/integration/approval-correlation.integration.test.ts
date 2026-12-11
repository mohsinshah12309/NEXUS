import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Worker, bundleWorkflowCode } from '@temporalio/worker';
import { expect, it } from 'vitest';

import type { ApprovalBinding } from '../../apps/worker/src/workflows/approval-correlation';

it.runIf(process.env['NEXUS_LOCAL_TEMPORAL_TEST'] === '1')(
  'requires correlated, unexpired approval on live Temporal and replays decisions',
  async () => {
    const connection = await Connection.connect({ address: '127.0.0.1:7233' });
    const native = await NativeConnection.connect({ address: '127.0.0.1:7233' });
    try {
      const client = new Client({ connection, namespace: 'default' });
      const taskQueue = `phase76-${randomUUID()}`;
      const workflowBundle = await bundleWorkflowCode({
        workflowsPath: path.resolve('apps/worker/src/workflows/incident-investigation.workflow.ts'),
      });
      const executed: string[] = [];
      const worker = await Worker.create({
        connection: native,
        namespace: 'default',
        taskQueue,
        workflowBundle,
        activities: {
          triageActivity: async (): Promise<object> => ({ stage: 'triage' }),
          investigateActivity: async (): Promise<object> => ({ stage: 'investigate' }),
          planRemediationActivity: async (): Promise<object> => ({
            remediationPlan: {
              id: randomUUID(),
              createdAt: new Date().toISOString(),
              requiresHumanApproval: true,
            },
          }),
          executeRemediationActivity: async (input: {
            executionId: string;
            approvalStatus: string;
            approvalId: string;
          }): Promise<object> => {
            expect(input.approvalStatus).toBe('approved');
            expect(input.approvalId).toBeTruthy();
            executed.push(input.executionId);
            return { executionResult: { status: 'completed' } };
          },
          verifyRecoveryActivity: async (): Promise<object> => ({
            recoveryEvidence: { status: 'healthy' },
          }),
        },
      });
      const histories = await worker.runUntil(async () => {
        const results = [];
        for (const decision of ['approve', 'reject']) {
          const id = randomUUID();
          const handle = await client.workflow.start('IncidentInvestigationWorkflow', {
            workflowId: `phase76-${id}`,
            taskQueue,
            workflowExecutionTimeout: '30 seconds',
            args: [
              {
                executionId: id,
                incidentId: id,
                organizationId: 'local',
                title: 'Approval test',
                description: 'Local fixture',
                severity: 'high',
                affectedServices: ['api'],
                approvalStatus: 'approved',
              },
            ],
          });
          let binding: ApprovalBinding | undefined;
          for (let attempt = 0; attempt < 100 && binding === undefined; attempt += 1) {
            binding = await handle.query<ApprovalBinding | undefined>('approvalContext');
            if (binding === undefined) await new Promise((resolve) => setTimeout(resolve, 100));
          }
          expect(binding).toBeDefined();
          const signal = {
            ...binding,
            approvalId: randomUUID(),
            decision,
            decidedBy: 'local-approver',
            decidedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 60000).toISOString(),
          };
          await handle.signal('approvalDecision', { ...signal, organizationId: 'other' });
          await handle.signal('approvalDecision', { ...signal, planVersion: 'stale' });
          await handle.signal('approvalDecision', {
            ...signal,
            expiresAt: new Date(0).toISOString(),
          });
          await handle.query('approvalContext');
          expect(executed).not.toContain(id);
          await handle.signal('approvalDecision', signal);
          expect(((await handle.result()) as { status: string }).status).toBe(
            decision === 'approve' ? 'completed' : 'rejected'
          );
          results.push(await handle.fetchHistory());
        }
        return results;
      });
      expect(executed).toHaveLength(1);
      for (const history of histories) await Worker.runReplayHistory({ workflowBundle }, history);
    } finally {
      await native.close();
      await connection.close();
    }
  },
  90_000
);
