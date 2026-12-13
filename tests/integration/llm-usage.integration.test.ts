import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import type { DatabaseService } from '../../apps/api/src/database/database.service';
import { PostgresCostsStore } from '../../apps/api/src/modules/costs/postgres-costs.store';
import { PostgresUsageLedger, type UsageRecord } from '../../apps/worker/src/activities/llm-usage';

it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'persists usage across worker instances and exposes tenant-scoped API totals',
  async () => {
    const schema = `phase81_${randomUUID().replaceAll('-', '')}`;
    const connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString });
    const pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const api = new PostgresCostsStore({
        getClient: () => ({ pool }),
      } as unknown as DatabaseService);
      expect((await api.getProviderUsageScoped('org', 'exec')).available).toBe(false);
      const first = new PostgresUsageLedger(pool);
      const reservation = {
        id: randomUUID(),
        organizationId: 'org',
        executionId: 'exec',
        provider: 'fixture',
        requestedModel: 'mock',
        versions: {
          promptVersion: 'a'.repeat(64),
          contextVersion: 'b'.repeat(64),
          configurationVersion: 'c'.repeat(64),
          catalogVersion: 'd'.repeat(64),
        },
      };
      await first.reserve(reservation);
      const second = new PostgresUsageLedger(pool);
      const record: UsageRecord = {
        ...reservation,
        model: 'mock',
        usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
        usageSource: 'provider',
        price: {
          provider: 'fixture',
          model: 'mock',
          version: 'v1',
          inputUsdPerMillion: 1,
          outputUsdPerMillion: 3,
        },
        costUsd: 0.00016,
      };
      await expect(
        second.complete({
          ...record,
          versions: { ...reservation.versions, promptVersion: 'e'.repeat(64) },
        })
      ).rejects.toThrow('binding conflict');
      await Promise.all(Array.from({ length: 12 }, () => second.complete(record)));
      expect(await api.getProviderUsageScoped('org', 'exec')).toMatchObject({
        available: true,
        complete: true,
        knownCostUsd: 0.00016,
        inputTokens: 100,
        outputTokens: 20,
      });
      await expect(second.complete({ ...record, organizationId: 'other' })).rejects.toThrow(
        'binding conflict'
      );
      await expect(second.complete({ ...record, costUsd: 1 })).rejects.toThrow('binding conflict');
      const pending = { ...reservation, id: randomUUID() };
      await first.reserve(pending);
      const unpriced = { ...reservation, id: randomUUID() };
      await first.reserve(unpriced);
      await second.complete({ ...record, id: unpriced.id, price: null, costUsd: null });
      expect(await second.totals('org', 'exec')).toMatchObject({
        pendingCalls: 1,
        unpricedCalls: 1,
        costUsd: 0.00016,
      });
      expect(await api.getProviderUsageScoped('org', 'exec')).toMatchObject({
        complete: false,
        pendingCalls: 1,
        unpricedCalls: 1,
      });
      expect(await api.getProviderUsageScoped('other', 'exec')).toMatchObject({
        knownCostUsd: 0,
        inputTokens: 0,
        pendingCalls: 0,
      });
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  },
  30000
);
