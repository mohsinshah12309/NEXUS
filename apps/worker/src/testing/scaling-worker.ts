import path from 'node:path';

import { NativeConnection, Worker, bundleWorkflowCode } from '@temporalio/worker';

import { workerCapacity } from '../capacity';
async function main(): Promise<void> {
  const native = await NativeConnection.connect({ address: '127.0.0.1:7233' });
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    const workflowBundle = await bundleWorkflowCode({
      workflowsPath: path.resolve('apps/worker/src/workflows/incident-investigation.workflow.ts'),
    });
    const worker = await Worker.create({
      ...workerCapacity({ WORKER_ACTIVITY_SLOTS: '2', WORKER_DRAIN_MS: '10000' }),
      connection: native,
      namespace: 'default',
      taskQueue: process.env['SCALING_QUEUE'] ?? '',
      workflowBundle,
      activities: {
        triageActivity: async (input: { executionId: string }): Promise<{ stage: string }> => {
          process.send?.({ kind: 'triage', id: input.executionId });
          if (process.env['SCALING_REPLICA'] === 'first') await gate;
          return { stage: 'triage' };
        },
        investigateActivity: async (): Promise<{ stage: string }> => ({ stage: 'investigate' }),
        planRemediationActivity: async (): Promise<{ stage: string }> => ({
          stage: 'planRemediation',
        }),
        executeRemediationActivity: async (): Promise<{ executionResult: { status: string } }> => ({
          executionResult: { status: 'completed' },
        }),
        verifyRecoveryActivity: async (): Promise<{ recoveryEvidence: { status: string } }> => ({
          recoveryEvidence: { status: 'healthy' },
        }),
      },
    });
    process.on('message', (message: unknown): void => {
      if (message === 'drain') {
        worker.shutdown();
        release();
      }
    });
    const running = worker.run();
    process.send?.({ kind: 'ready' });
    await running;
  } finally {
    release();
    await native.close();
  }
}
void main()
  .catch((error: unknown): void => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => process.disconnect?.());
