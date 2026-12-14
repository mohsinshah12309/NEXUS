import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { z } from 'zod';

import {
  PostgresEventStore,
  PostgresQuotaStore,
  PostgresEventOutbox,
  replayExecutionEvents,
  type DomainEvent,
} from '@nexus/shared';

import type { StartIncidentWorkflowPayload } from '../temporal/temporal.service';

const TaskId = z.object({ id: z.string().uuid() }).strict();
const Send = z
  .object({
    message: z
      .object({
        kind: z.literal('message'),
        role: z.literal('user'),
        messageId: z.string().min(1).max(128),
        parts: z.tuple([
          z
            .object({
              kind: z.literal('data'),
              data: z
                .object({ executionId: z.string().uuid(), incidentId: z.string().uuid() })
                .strict(),
            })
            .strict(),
        ]),
      })
      .strict(),
  })
  .strict();
const Request = z
  .object({
    jsonrpc: z.literal('2.0'),
    id: z.union([z.string().max(128), z.number().finite()]),
    method: z.string().max(128),
    params: z.unknown(),
  })
  .strict();
export interface A2ATemporal {
  startIncidentInvestigationWorkflow(
    payload: StartIncidentWorkflowPayload,
    rejectDuplicate: boolean
  ): Promise<unknown>;
  inspectA2AWorkflow(id: string): Promise<{ state: string; result?: unknown }>;
  cancelA2AWorkflow(id: string): Promise<void>;
}
class ProtocolError extends Error {
  constructor(
    readonly code: number,
    message: string
  ) {
    super(message);
  }
}
interface TaskRow {
  id: string;
  context_id: string;
  workflow_id: string;
  message_id: string;
  incident_id: string;
  terminal: string | null;
  created_at: Date;
}
export class A2ATaskService {
  constructor(
    private readonly pool: Pool,
    private readonly temporal: A2ATemporal
  ) {
    this.quotas = new PostgresQuotaStore(
      pool,
      () => JSON.parse(process.env['NEXUS_QUOTAS_JSON'] ?? '{}') as unknown
    );
    this.events = new PostgresEventStore(pool);
    this.outbox = new PostgresEventOutbox(this.events);
  }
  private readonly quotas: PostgresQuotaStore;
  private readonly events: PostgresEventStore;
  private readonly outbox: PostgresEventOutbox;
  private ready: Promise<void> | undefined;
  private async initialize(): Promise<void> {
    await this.outbox.initialize();
    await this.quotas.initialize();
    this.ready ??= (async (): Promise<void> => {
      const db = await this.pool.connect();
      try {
        await db.query('BEGIN');
        await db.query("SELECT pg_advisory_xact_lock(hashtext('nexus-a2a-schema'))");
        await db.query(
          `CREATE TABLE IF NOT EXISTS a2a_tasks (organization_id text NOT NULL,id uuid NOT NULL,context_id uuid NOT NULL,workflow_id text NOT NULL,message_id text NOT NULL,incident_id uuid NOT NULL,terminal text,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(organization_id,id),UNIQUE(organization_id,message_id))`
        );
        await db.query('COMMIT');
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      } finally {
        db.release();
      }
    })().catch((error: unknown) => {
      this.ready = undefined;
      throw error;
    });
    await this.ready;
  }
  private event(
    org: string,
    id: string,
    sequence: number,
    payload: DomainEvent['payload']
  ): DomainEvent {
    return {
      schemaVersion: 1,
      eventId: randomUUID(),
      organizationId: org,
      aggregateType: 'execution',
      aggregateId: id,
      sequence,
      correlationId: id,
      causationId: null,
      occurredAt: new Date().toISOString(),
      producer: 'api',
      payload,
    };
  }
  private async claimTask(
    org: string,
    id: string,
    incidentId: string,
    workflowId: string,
    messageId: string,
    agentId: string,
    workflowVersionId: string
  ): Promise<TaskRow> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      await this.quotas.reserveInTransaction(db, org, 'execution:' + id, 'executions', 1);
      const inserted = await db.query<TaskRow>(
        `INSERT INTO a2a_tasks(organization_id,id,context_id,workflow_id,message_id,incident_id) VALUES($1,$2,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING *`,
        [org, id, workflowId, messageId, incidentId]
      );
      const row = inserted.rows[0];
      if (row === undefined)
        throw new ProtocolError(-32602, 'Concurrent message; retry the same request');
      await this.outbox.appendInTransaction(db, org, id, 0, [
        this.event(org, id, 1, { type: 'execution.created', data: { agentId, workflowVersionId } }),
      ]);
      await db.query('COMMIT');
      return row;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }
  private async recordObservedState(org: string, task: TaskRow, observed: string): Promise<string> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))', [org, task.id]);
      const locked = await db.query<{ terminal: string | null }>(
        'SELECT terminal FROM a2a_tasks WHERE organization_id=$1 AND id=$2 FOR UPDATE',
        [org, task.id]
      );
      const current = locked.rows[0];
      if (current === undefined) throw new ProtocolError(-32001, 'Task not found');
      if (current.terminal !== null) {
        await db.query('COMMIT');
        return current.terminal;
      }
      const history = await this.events.readWith(db, org, task.id),
        batch: DomainEvent[] = [];
      let state = replayExecutionEvents(org, task.id, history);
      if (state === undefined) {
        const source = await db.query<{ agent_id: string | null; workflow_version_id: string }>(
          'SELECT agent_id,workflow_version_id FROM executions WHERE organization_id::text=$1 AND id=$2 AND deleted_at IS NULL',
          [org, task.id]
        );
        const value = source.rows[0];
        if (value === undefined) throw new ProtocolError(-32001, 'Task not found');
        batch.push(
          this.event(org, task.id, 1, {
            type: 'execution.created',
            data: { agentId: value.agent_id, workflowVersionId: value.workflow_version_id },
          })
        );
        state = replayExecutionEvents(org, task.id, batch);
      }
      if (state === undefined) throw new Error('Missing event state');
      const target =
        observed === 'working'
          ? 'running'
          : observed === 'canceled'
            ? 'cancelled'
            : observed === 'completed'
              ? 'completed'
              : 'failed';
      let previous = state.status;
      if (previous === 'pending' && target === 'completed') {
        batch.push(
          this.event(org, task.id, history.length + batch.length + 1, {
            type: 'execution.status_changed',
            data: { from: 'pending', to: 'running' },
          })
        );
        previous = 'running';
      }
      if (previous !== target)
        batch.push(
          this.event(org, task.id, history.length + batch.length + 1, {
            type: 'execution.status_changed',
            data: { from: previous, to: target },
          })
        );
      if (batch.length > 0)
        await this.outbox.appendInTransaction(db, org, task.id, history.length, batch);
      if (observed !== 'working')
        await db.query(
          'UPDATE a2a_tasks SET terminal=$3 WHERE organization_id=$1 AND id=$2 AND terminal IS NULL',
          [org, task.id, observed]
        );
      await db.query('COMMIT');
      return observed;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }
  async dispatch(organizationId: string, raw: unknown): Promise<Record<string, unknown>> {
    const parsed = Request.safeParse(raw);
    if (!parsed.success)
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    const request = parsed.data;
    try {
      if (!['message/send', 'tasks/get', 'tasks/cancel'].includes(request.method))
        throw new ProtocolError(-32601, 'Method not found');
      await this.initialize();
      let task: TaskRow;
      if (request.method === 'message/send') {
        const message = Send.parse(request.params).message,
          data = message.parts[0].data;
        const found = await this.pool.query<TaskRow>(
          'SELECT * FROM a2a_tasks WHERE organization_id=$1 AND (id=$2 OR message_id=$3)',
          [organizationId, data.executionId, message.messageId]
        );
        const existing = found.rows[0];
        if (existing !== undefined) {
          if (
            found.rows.length !== 1 ||
            existing.id !== data.executionId ||
            existing.incident_id !== data.incidentId ||
            existing.message_id !== message.messageId
          )
            throw new ProtocolError(-32602, 'Message identity conflict');
          task = existing;
        } else {
          const source = await this.pool.query<{
            agent_id: string;
            workflow_version_id: string;
            title: string;
            description: string;
            severity: StartIncidentWorkflowPayload['severity'];
            affected_services: string[];
            tool_permissions: string[];
          }>(
            `SELECT e.agent_id,e.workflow_version_id,i.title,i.description,i.severity,i.affected_services,a.tool_permissions FROM executions e JOIN incidents i ON i.organization_id=e.organization_id AND i.id::text=$3 JOIN agents a ON a.id=e.agent_id AND a.organization_id=e.organization_id WHERE e.id::text=$2 AND e.organization_id::text=$1 AND e.deleted_at IS NULL AND e.status='pending' AND a.status='production' AND a.deleted_at IS NULL AND (e.input->>'incidentId'=i.id::text OR i.execution_id=e.id)`,
            [organizationId, data.executionId, data.incidentId]
          );
          const value = source.rows[0];
          if (value === undefined) throw new ProtocolError(-32001, 'Task not found');
          const workflowId = `incident-${organizationId.slice(0, 8)}-${data.executionId}`;
          task = await this.claimTask(
            organizationId,
            data.executionId,
            data.incidentId,
            workflowId,
            message.messageId,
            value.agent_id,
            value.workflow_version_id
          );
          // Durable claim precedes the external side effect. Unknown starts are never automatically reissued.
          try {
            await this.temporal.startIncidentInvestigationWorkflow(
              {
                workflowId,
                organizationId,
                executionId: data.executionId,
                incidentId: data.incidentId,
                agentId: value.agent_id,
                workflowVersionId: value.workflow_version_id,
                title: value.title,
                description: value.description,
                severity: value.severity,
                affectedServices: value.affected_services,
                toolPermissions: value.tool_permissions,
              },
              true
            );
          } catch {
            /* Inspect Temporal to reconcile an acknowledged or unknown start. */
          }
        }
      } else {
        const { id } = TaskId.parse(request.params);
        const found = await this.pool.query<TaskRow>(
          'SELECT * FROM a2a_tasks WHERE organization_id=$1 AND id=$2',
          [organizationId, id]
        );
        const row = found.rows[0];
        if (row === undefined) throw new ProtocolError(-32001, 'Task not found');
        task = row;
      }
      let state = task.terminal;
      let cancellationRequested = false;
      if (state === null) {
        let observed = await this.temporal.inspectA2AWorkflow(task.workflow_id);
        if (request.method === 'tasks/cancel') {
          if (observed.state !== 'RUNNING')
            throw new ProtocolError(-32002, 'Task cannot be canceled');
          await this.temporal.cancelA2AWorkflow(task.workflow_id);
          cancellationRequested = true;
          observed = await this.temporal.inspectA2AWorkflow(task.workflow_id);
        }
        const result = z.object({ status: z.string() }).safeParse(observed.result);
        state =
          observed.state === 'RUNNING'
            ? 'working'
            : observed.state === 'CANCELLED'
              ? 'canceled'
              : observed.state === 'COMPLETED' &&
                  result.success &&
                  result.data.status === 'completed'
                ? 'completed'
                : observed.state === 'COMPLETED' &&
                    result.success &&
                    result.data.status === 'rejected'
                  ? 'rejected'
                  : 'failed';
        state = await this.recordObservedState(organizationId, task, state);
      } else if (request.method === 'tasks/cancel')
        throw new ProtocolError(-32002, 'Task cannot be canceled');
      return {
        jsonrpc: '2.0',
        id: request.id,
        result: {
          kind: 'task',
          id: task.id,
          contextId: task.context_id,
          status: { state },
          metadata: { cancellationRequested },
        },
      };
    } catch (error) {
      const code =
        error instanceof ProtocolError ? error.code : error instanceof z.ZodError ? -32602 : -32603;
      return {
        jsonrpc: '2.0',
        id: request.id,
        error: {
          code,
          message:
            error instanceof ProtocolError
              ? error.message
              : code === -32602
                ? 'Invalid params'
                : 'Task service unavailable; retry status lookup',
        },
      };
    }
  }
}
export function a2aAgentCard(endpoint: string): Record<string, unknown> {
  const url = new URL(endpoint);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  )
    throw new Error('A2A endpoint must use HTTPS outside localhost');
  return {
    name: 'NEXUS incident agent',
    description:
      'Start a provisioned pending incident execution and poll or cancel its durable task.',
    url: url.toString(),
    version: '1.0.0',
    protocolVersion: '0.3.0',
    preferredTransport: 'JSONRPC',
    capabilities: { streaming: false, pushNotifications: false },
    defaultInputModes: ['application/json'],
    defaultOutputModes: ['application/json'],
    securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
    security: [{ bearer: [] }],
    skills: [
      {
        id: 'incident-investigation',
        name: 'Incident investigation',
        description:
          'One data part containing executionId and incidentId. Requires executions:write and X-Org-Id. No continuation, streaming, or push notifications.',
        tags: ['incident', 'operations'],
      },
    ],
  };
}
