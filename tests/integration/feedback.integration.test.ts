import { randomUUID } from 'node:crypto';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import { ReviewedFeedbackSchema } from '@nexus/evaluations';
import { asOrganizationId, asUserId } from '@nexus/shared';

import { PostgresFeedbackStore } from '../../apps/api/src/modules/evaluations/feedback.store';
import { runIncidentContractGate } from '../../apps/worker/src/evaluations/incident-evaluator';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'requires independent review and feeds only approved corrections into the actual regression gate',
  async () => {
    const schema = 'feedback_' + randomUUID().replaceAll('-', ''),
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}` }),
      file = path.join(tmpdir(), `nexus-feedback-${randomUUID()}.json`);
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query(
        'CREATE TABLE executions (id uuid,organization_id text,deleted_at timestamptz)'
      );
      const executionId = randomUUID(),
        actor = {
          organizationId: asOrganizationId(randomUUID()),
          userId: asUserId(randomUUID()),
          email: 'author@example.test',
          role: 'admin' as const,
        },
        reviewer = { ...actor, userId: asUserId(randomUUID()) };
      await pool.query('INSERT INTO executions VALUES ($1,$2,NULL)', [
        executionId,
        actor.organizationId,
      ]);
      const data = JSON.parse(
        await readFile('docs/evaluations/incident-contracts-v2.json', 'utf8')
      ) as { cases: unknown[] };
      const store = new PostgresFeedbackStore(pool),
        input = { executionId, correction: data.cases[0] };
      await expect(
        store.submit({ ...actor, organizationId: asOrganizationId(randomUUID()) }, input)
      ).rejects.toThrow('unavailable');
      const pending = await store.submit(actor, input);
      expect((await store.export(actor.organizationId)).records).toHaveLength(0);
      await expect(store.review(actor, pending.id, 'approved')).rejects.toThrow('conflict');
      await store.review(reviewer, pending.id, 'approved');
      await expect(store.review(reviewer, pending.id, 'rejected')).rejects.toThrow('conflict');
      const rejected = await store.submit(actor, input);
      await store.review(reviewer, rejected.id, 'rejected');
      const exported = await store.export(actor.organizationId);
      expect(exported.records).toHaveLength(1);
      expect((await store.export('other')).records).toHaveLength(0);
      expect(
        ReviewedFeedbackSchema.safeParse({
          ...exported,
          records: exported.records.map((record) => ({
            ...record,
            reviewedBy: record.submittedBy,
          })),
        }).success
      ).toBe(false);
      await writeFile(file, JSON.stringify(exported));
      const report = await runIncidentContractGate(
        'docs/evaluations/incident-contracts-v2.json',
        5000,
        file
      );
      expect(report.results).toHaveLength(13);
      expect(report.passed).toBe(true);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
      await unlink(file).catch(() => undefined);
    }
  },
  30000
);
