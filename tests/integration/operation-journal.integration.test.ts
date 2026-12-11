import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it, vi } from 'vitest';

import {
  PostgresExecutionHistoryStore,
  executeIdempotentActivity,
} from '../../apps/worker/src/activities/execution-history';

it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'serializes concurrent effects and recovers journal results across PostgreSQL store instances',
  async () => {
    const schema = `phase74_${randomUUID().replaceAll('-', '')}`;
    const connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString });
    const pool = new Pool({ connectionString, options: `-c search_path=${schema}`, max: 12 });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query(
        'CREATE TABLE external_effects (operation TEXT PRIMARY KEY, count INTEGER NOT NULL)'
      );
      const stores = Array.from(
        { length: 12 },
        () => new PostgresExecutionHistoryStore({ executor: pool })
      );
      // Schema setup is serialized before admitting parallel workers.
      for (const store of stores) {
        await store.findCompletedStep('bootstrap', 'bootstrap');
        await store.operationJournal.claim({
          organizationId: 'setup',
          executionId: 'setup',
          idempotencyKey: 'setup',
          fingerprint: 'setup',
        });
      }
      const base = {
        organizationId: 'local',
        executionId: 'operation-test',
        idempotencyKey: 'restart',
        stepName: 'execute',
        sideEffectInput: { action: 'restart' },
      };
      const effect = async (): Promise<{ result: string }> => {
        await pool.query(
          "INSERT INTO external_effects VALUES ('restart', 1) ON CONFLICT (operation) DO UPDATE SET count = external_effects.count + 1"
        );
        return { result: 'applied' };
      };
      const outcomes = await Promise.allSettled(
        stores.map((historyStore) =>
          executeIdempotentActivity({ ...base, historyStore, execute: effect })
        )
      );
      expect(outcomes.some((r) => r.status === 'fulfilled')).toBe(true);
      expect(
        (await pool.query("SELECT count FROM external_effects WHERE operation = 'restart'")).rows[0]
          ?.count
      ).toBe(1);
      const restarted = new PostgresExecutionHistoryStore({ executor: pool });
      expect(
        (await executeIdempotentActivity({ ...base, historyStore: restarted, execute: effect }))
          .reusedCachedResult
      ).toBe(true);
      expect(
        (await pool.query("SELECT count FROM external_effects WHERE operation = 'restart'")).rows[0]
          ?.count
      ).toBe(1);

      const uncertain = { ...base, executionId: 'lost-response' };
      const crash = vi.fn(async (): Promise<{ result: string }> => {
        await effect();
        throw new Error('crash after external commit');
      });
      await expect(
        executeIdempotentActivity({ ...uncertain, historyStore: restarted, execute: crash })
      ).rejects.toThrow('crash');
      const afterCrash = new PostgresExecutionHistoryStore({ executor: pool });
      await expect(
        executeIdempotentActivity({ ...uncertain, historyStore: afterCrash, execute: crash })
      ).rejects.toMatchObject({ type: 'NexusOperationInDoubt' });
      expect(crash).toHaveBeenCalledTimes(1);
      expect(
        (await pool.query("SELECT count FROM external_effects WHERE operation = 'restart'")).rows[0]
          ?.count
      ).toBe(2);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  },
  30_000
);
