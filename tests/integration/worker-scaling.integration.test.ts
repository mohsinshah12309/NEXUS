import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { Client, Connection } from '@temporalio/client';
import { expect, it } from 'vitest';
function waitMessage(child: ChildProcess, kind: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Worker message timeout: ' + kind));
    }, 20000);
    const onMessage = (message: unknown): void => {
      if (
        typeof message === 'object' &&
        message !== null &&
        (message as { kind?: string }).kind === kind
      ) {
        cleanup();
        resolve();
      }
    };
    const onExit = (): void => {
      cleanup();
      reject(new Error('Worker exited before ' + kind));
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      child.off('message', onMessage);
      child.off('exit', onExit);
    };
    child.on('message', onMessage);
    child.once('exit', onExit);
  });
}
it.runIf(process.env['NEXUS_LOCAL_TEMPORAL_TEST'] === '1')(
  'drains one worker process while a second completes shared-queue workflows',
  async () => {
    const connection = await Connection.connect({ address: '127.0.0.1:7233' });
    const children: ChildProcess[] = [],
      exits: Promise<number | null>[] = [],
      calls = new Map<string, number>();
    try {
      const taskQueue = 'phase119-' + randomUUID(),
        client = new Client({ connection, namespace: 'default' });
      const make = async (replica: string): Promise<ChildProcess> => {
        const child = fork(path.resolve('apps/worker/src/testing/scaling-worker.ts'), [], {
          execArgv: ['--import', 'tsx'],
          env: { ...process.env, SCALING_QUEUE: taskQueue, SCALING_REPLICA: replica },
          stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
        });
        children.push(child);
        exits.push(new Promise((resolve) => child.once('exit', resolve)));
        child.stderr?.on('data', () => undefined);
        child.on('message', (message: unknown): void => {
          const value = message as { kind?: string; id?: string };
          if (value.kind === 'triage' && value.id !== undefined)
            calls.set(value.id, (calls.get(value.id) ?? 0) + 1);
        });
        await waitMessage(child, 'ready');
        return child;
      };
      const start = async (): ReturnType<Client['workflow']['start']> => {
        const id = randomUUID();
        return client.workflow.start('IncidentInvestigationWorkflow', {
          workflowId: 'phase119-' + id,
          taskQueue,
          workflowExecutionTimeout: '45 seconds',
          args: [
            {
              executionId: id,
              incidentId: id,
              organizationId: 'local-test',
              title: 'Scaling test',
              description: 'Fixture activities only',
              severity: 'low',
              affectedServices: ['api'],
            },
          ],
        });
      };
      const first = await make('first');
      const entered = waitMessage(first, 'triage');
      const one = await start();
      await entered;
      await make('second');
      first.send('drain');
      expect(await exits[0]).toBe(0);
      const two = await start();
      expect(((await one.result()) as { status: string }).status).toBe('completed');
      expect(((await two.result()) as { status: string }).status).toBe('completed');
      expect([...calls.values()]).toEqual([1, 1]);
    } finally {
      for (const child of children) {
        if (child.connected) child.send('drain');
      }
      await Promise.all(exits);
      await connection.close();
    }
  },
  90000
);
