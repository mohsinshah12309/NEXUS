import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import { createDefaultToolRegistry } from '@nexus/tool-registry';

import { PostgresRuntimePolicySource } from '../../apps/worker/src/activities/runtime-tool-authorization';

it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'reads current scoped grants, policies and approval revocation from PostgreSQL',
  async () => {
    const schema = `phase77_${randomUUID().replaceAll('-', '')}`;
    const connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString });
    const pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query(`CREATE TABLE agents (id text, organization_id text, status text, deleted_at timestamptz, tool_permissions jsonb, scopes jsonb);
      CREATE TABLE agent_tool_permissions (agent_id text, organization_id text, tool_name text, allowed boolean);
      CREATE TABLE approval_requests (id text, organization_id text, execution_id text, status text, revoked_at timestamptz, expires_at timestamptz, context jsonb);
      CREATE TABLE organization_policies (organization_id text, is_active boolean, rules jsonb);`);
      await pool.query(`INSERT INTO agents VALUES ('agent', 'tenant', 'production', NULL, '["restart-service"]', '["resource:api"]');
      INSERT INTO approval_requests VALUES ('approval', 'tenant', 'execution', 'approved', NULL, now() + interval '1 hour', '{"remediationPlanId":"plan","remediationPlanVersion":"version"}');`);
      const source = new PostgresRuntimePolicySource(pool);
      const input = {
        organizationId: 'tenant',
        executionId: 'execution',
        incidentId: 'incident',
        agentId: 'agent',
        approvalId: 'approval',
        title: 'test',
        description: 'test',
        severity: 'high' as const,
        affectedServices: ['api'],
      };
      const tool = createDefaultToolRegistry().get('restart-service');
      if (tool === undefined) throw new Error('Missing fixture');
      // Supply a plan envelope: this test isolates the authority query, not plan schema validation.
      const context = { ...input, remediationPlan: { id: 'plan', createdAt: 'version' } };
      const load = (): ReturnType<PostgresRuntimePolicySource['load']> =>
        source.load(context as Parameters<PostgresRuntimePolicySource['load']>[0], tool.definition);
      expect((await load())?.approvalValid).toBe(true);
      await pool.query("UPDATE approval_requests SET status = 'revoked', revoked_at = now()");
      expect((await load())?.approvalValid).toBe(false);
      await pool.query(
        "INSERT INTO agent_tool_permissions VALUES ('agent', 'tenant', 'restart-service', false)"
      );
      expect((await load())?.explicitlyDenied).toBe(true);
      expect(
        await source.load({ ...input, organizationId: 'other' }, tool.definition)
      ).toBeUndefined();
      await pool.query('UPDATE agents SET deleted_at = now()');
      expect(await load()).toBeUndefined();
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  },
  30_000
);
