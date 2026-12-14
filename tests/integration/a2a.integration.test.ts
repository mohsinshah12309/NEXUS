import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it, vi } from 'vitest';

import {
  A2ATaskService,
  a2aAgentCard,
} from '../../apps/api/src/modules/executions/a2a-task.service';

it('advertises only the supported authenticated protocol and rejects insecure remote discovery', () => {
  expect(a2aAgentCard('https://example.test/api/a2a')).toMatchObject({
    protocolVersion: '0.3.0',
    capabilities: { streaming: false, pushNotifications: false },
    security: [{ bearer: [] }],
  });
  expect(() => a2aAgentCard('http://example.test/a2a')).toThrow('HTTPS');
  expect(() => a2aAgentCard('https://user:secret@example.test/a2a')).toThrow();
});
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'persists idempotent tenant tasks and reconciles actual workflow outcomes without repeating unknown starts',
  async () => {
    const schema = 'a2a_' + randomUUID().replaceAll('-', ''),
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
    const org = randomUUID(),
      execution = randomUUID(),
      incident = randomUUID(),
      agent = randomUUID();
    let state = 'RUNNING',
      outcome = 'completed';
    const temporal = {
      startIncidentInvestigationWorkflow: vi.fn(async () => ({})),
      inspectA2AWorkflow: vi.fn(async () => ({ state, result: { status: outcome } })),
      cancelA2AWorkflow: vi.fn(async () => {
        state = 'CANCELLED';
      }),
    };
    const request = {
      jsonrpc: '2.0',
      id: 'client-1',
      method: 'message/send',
      params: {
        message: {
          kind: 'message',
          role: 'user',
          messageId: 'one',
          parts: [{ kind: 'data', data: { executionId: execution, incidentId: incident } }],
        },
      },
    };
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query(
        `CREATE TABLE executions (id uuid,organization_id uuid,agent_id uuid,workflow_version_id uuid,status text,input jsonb,deleted_at timestamptz);CREATE TABLE incidents(id uuid,organization_id uuid,execution_id uuid,title text,description text,severity text,affected_services jsonb);CREATE TABLE agents(id uuid,organization_id uuid,status text,deleted_at timestamptz,tool_permissions jsonb)`
      );
      await pool.query("INSERT INTO executions VALUES ($1,$2,$3,$4,'pending',$5,NULL)", [
        execution,
        org,
        agent,
        randomUUID(),
        JSON.stringify({ incidentId: incident }),
      ]);
      await pool.query(
        `INSERT INTO incidents VALUES ($1,$2,$3,'latency','inspect','low','["api"]')`,
        [incident, org, execution]
      );
      await pool.query(`INSERT INTO agents VALUES ($1,$2,'production',NULL,'["read-runbooks"]')`, [
        agent,
        org,
      ]);
      const service = new A2ATaskService(pool, temporal);
      expect(await service.dispatch(randomUUID(), request)).toMatchObject({
        error: { code: -32001 },
      });
      expect(temporal.startIncidentInvestigationWorkflow).not.toHaveBeenCalled();
      await pool.query(
        `CREATE FUNCTION fail_outbox_fixture() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'injected outbox failure'; END $f$;CREATE TRIGGER fail_outbox_fixture BEFORE INSERT ON domain_event_outbox FOR EACH STATEMENT EXECUTE FUNCTION fail_outbox_fixture()`
      );
      expect(await service.dispatch(org, request)).toMatchObject({ error: { code: -32603 } });
      expect((await pool.query('SELECT * FROM a2a_tasks')).rows).toHaveLength(0);
      expect(temporal.startIncidentInvestigationWorkflow).not.toHaveBeenCalled();
      await pool.query('DROP TRIGGER fail_outbox_fixture ON domain_event_outbox');
      expect(await service.dispatch(org, request)).toMatchObject({
        result: { id: execution, status: { state: 'working' } },
      });
      expect(temporal.startIncidentInvestigationWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: org, agentId: agent, executionId: execution }),
        true
      );
      await Promise.all(
        Array.from({ length: 8 }, () => new A2ATaskService(pool, temporal).dispatch(org, request))
      );
      expect(temporal.startIncidentInvestigationWorkflow).toHaveBeenCalledTimes(1);
      expect(
        await service.dispatch(org, {
          ...request,
          params: { message: { ...request.params.message, messageId: 'changed' } },
        })
      ).toMatchObject({ error: { code: -32602 } });
      const get = { jsonrpc: '2.0', id: 2, method: 'tasks/get', params: { id: execution } };
      const count = temporal.inspectA2AWorkflow.mock.calls.length;
      expect(await service.dispatch(randomUUID(), get)).toMatchObject({ error: { code: -32001 } });
      expect(temporal.inspectA2AWorkflow.mock.calls).toHaveLength(count);
      expect(await service.dispatch(org, { ...get, method: 'tasks/cancel' })).toMatchObject({
        result: { status: { state: 'canceled' } },
      });
      expect(await service.dispatch(org, { ...get, method: 'tasks/cancel' })).toMatchObject({
        error: { code: -32002 },
      });
      temporal.inspectA2AWorkflow.mockRejectedValueOnce(new Error('secret transport failure'));
      // Persisted terminal status remains available during a Temporal outage.
      expect(await service.dispatch(org, get)).toMatchObject({
        result: { status: { state: 'canceled' } },
      });
      temporal.inspectA2AWorkflow
        .mockReset()
        .mockImplementation(async () => ({ state, result: { status: outcome } }));
      const second = randomUUID(),
        next = {
          ...request,
          params: {
            message: {
              ...request.params.message,
              messageId: 'two',
              parts: [{ kind: 'data', data: { executionId: second, incidentId: incident } }],
            },
          },
        };
      await pool.query("INSERT INTO executions VALUES ($1,$2,$3,$4,'pending',$5,NULL)", [
        second,
        org,
        agent,
        randomUUID(),
        JSON.stringify({ incidentId: incident }),
      ]);
      state = 'COMPLETED';
      outcome = 'recovery_unverified';
      expect(await service.dispatch(org, next)).toMatchObject({
        result: { status: { state: 'failed' } },
      });
      const third = randomUUID(),
        unknown = {
          ...request,
          params: {
            message: {
              ...request.params.message,
              messageId: 'three',
              parts: [{ kind: 'data', data: { executionId: third, incidentId: incident } }],
            },
          },
        };
      await pool.query("INSERT INTO executions VALUES ($1,$2,$3,$4,'pending',$5,NULL)", [
        third,
        org,
        agent,
        randomUUID(),
        JSON.stringify({ incidentId: incident }),
      ]);
      temporal.startIncidentInvestigationWorkflow.mockRejectedValue(new Error('unknown start'));
      temporal.inspectA2AWorkflow.mockRejectedValue(new Error('not found'));
      expect(await service.dispatch(org, unknown)).toMatchObject({ error: { code: -32603 } });
      await service.dispatch(org, unknown);
      expect(temporal.startIncidentInvestigationWorkflow).toHaveBeenCalledTimes(3);
      expect(await service.dispatch(org, { ...get, method: 'message/stream' })).toMatchObject({
        error: { code: -32601 },
      });
      expect(await service.dispatch(org, { ...get, params: { id: 'invalid' } })).toMatchObject({
        error: { code: -32602 },
      });
      expect(await service.dispatch(org, { ...get, jsonrpc: '1.0' })).toMatchObject({
        error: { code: -32600 },
      });
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  }
);
