import { randomBytes, randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import { dumpLocalDatabase, sealBackup, restoreLocalDrill } from '@nexus/shared';
it.runIf(process.env['NEXUS_LOCAL_BACKUP_TEST'] === '1')(
  'restores relational and Temporal persistence into disposable databases and measures recovery',
  async () => {
    const key = randomBytes(32).toString('hex'),
      schema = 'drill_' + randomUUID().replaceAll('-', ''),
      admin = new Pool({
        connectionString: 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational',
      });
    const reports = [];
    try {
      await admin.query(
        `CREATE SCHEMA ${schema};CREATE TABLE ${schema}.sentinel(value text);INSERT INTO ${schema}.sentinel VALUES('restored')`
      );
      for (const database of [
        'nexus_relational',
        'nexus_temporal',
        'nexus_temporal_visibility',
      ] as const) {
        const capturedAt = new Date().toISOString(),
          dump = await dumpLocalDatabase(database),
          archive = sealBackup(dump, database, key, capturedAt);
        const report = await restoreLocalDrill(archive, key, async (target) => {
          if (database !== 'nexus_relational') return;
          const restored = new Pool({
            connectionString: 'postgresql://postgres:postgres@127.0.0.1:5432/' + target,
          });
          try {
            expect(
              (await restored.query(`SELECT value FROM ${schema}.sentinel`)).rows[0].value
            ).toBe('restored');
          } finally {
            await restored.end();
          }
        });
        expect(report.restoredTables).toBeGreaterThan(0);
        expect(report.restoreDurationMs).toBeGreaterThan(0);
        reports.push(report);
      }
      process.stdout.write('Restore drill measurements ' + JSON.stringify(reports) + '\n');
      await expect(
        restoreLocalDrill(sealBackup(Buffer.from('bad'), 'nexus_relational', key), key)
      ).rejects.toThrow();
      const remaining = await admin.query(
        "SELECT datname FROM pg_database WHERE datname LIKE 'nexus_restore_%'"
      );
      expect(remaining.rows).toHaveLength(0);
    } finally {
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
  120000
);
