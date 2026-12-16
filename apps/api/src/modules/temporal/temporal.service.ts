/**
 * @nexus/api - Temporal Client Service
 * Phase 18: Connects NestJS API to Temporal Server (nexus-default namespace, nexus-incident-queue)
 */

import {
  HttpException,
  HttpStatus,
  Injectable,
  type OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Client, Connection } from '@temporalio/client';

import { Observability, injectW3CTraceHeaders } from '@nexus/observability';
import {
  PostgresQuotaStore,
  QuotaExceededError,
  temporalTlsOptions,
  issueServiceProof,
} from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';

export const TEMPORAL_DEFAULT_ADDRESS = 'localhost:7233';
export const TEMPORAL_DEFAULT_NAMESPACE = 'nexus-default';
export const TEMPORAL_INCIDENT_TASK_QUEUE = 'nexus-incident-queue';
export const TEMPORAL_INCIDENT_WORKFLOW = 'IncidentInvestigationWorkflow';

export interface StartIncidentWorkflowPayload {
  readonly agentId?: string | undefined;
  readonly toolPermissions?: readonly string[] | undefined;
  readonly serviceProof?: string | undefined;
  readonly workflowId?: string | undefined;
  readonly executionId: string;
  readonly incidentId: string;
  readonly organizationId: string;
  readonly title: string;
  readonly description: string;
  readonly severity: 'critical' | 'high' | 'medium' | 'low';
  readonly affectedServices: readonly string[];
  readonly workflowVersionId?: string | undefined;
  readonly traceHeaders?: Readonly<Record<string, string>> | undefined;
}

export interface StartedTemporalWorkflowHandle {
  readonly workflowId: string;
  readonly runId: string;
  readonly namespace: string;
  readonly taskQueue: string;
}

export interface ResumeOrRestartWorkflowPayload {
  readonly workflowId?: string | undefined;
  readonly executionId: string;
  readonly incidentId?: string | undefined;
  readonly organizationId: string;
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  readonly severity?: 'critical' | 'high' | 'medium' | 'low' | undefined;
  readonly affectedServices?: readonly string[] | undefined;
  readonly workflowVersionId?: string | undefined;
  readonly resumedFrom: string | null;
  readonly resumeCount: number;
  readonly reason: string;
  readonly workerId?: string | null | undefined;
  readonly pendingStepsRemaining: readonly string[];
  readonly traceHeaders?: Readonly<Record<string, string>> | undefined;
}

export interface TemporalResumeOutcome {
  readonly mode: 'signaled' | 'restarted';
  readonly workflowId: string;
  readonly runId: string;
  readonly namespace: string;
  readonly taskQueue: string;
}

const DEFAULT_RETENTION_SECONDS = 7 * 24 * 60 * 60;

type RegisterNamespaceRetention = NonNullable<
  Parameters<
    Connection['workflowService']['registerNamespace']
  >[0]['workflowExecutionRetentionPeriod']
>;

const NAMESPACE_RETENTION_PERIOD: RegisterNamespaceRetention = {
  seconds: DEFAULT_RETENTION_SECONDS as unknown as NonNullable<
    RegisterNamespaceRetention['seconds']
  >,
};

function isNamespaceNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  return code === 5 || message.includes('not found');
}

function isNamespaceAlreadyExistsError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  return code === 6 || message.includes('already exists');
}

function isWorkflowNotFoundOrClosedError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  return (
    code === 5 ||
    name === 'WorkflowNotFoundError' ||
    message.includes('not found') ||
    message.includes('already completed') ||
    message.includes('already closed')
  );
}

function nonEmptyOrFallback(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : fallback;
}

@Injectable()
export class TemporalService implements OnModuleDestroy {
  private quotas: PostgresQuotaStore | undefined;
  constructor(private readonly database: DatabaseService) {}

  private readonly observability = new Observability();
  private connection: Connection | undefined;
  private client: Client | undefined;
  private namespaceVerified = false;

  private getConfig(): { readonly address: string; readonly namespace: string } {
    return {
      address: nonEmptyOrFallback(process.env['TEMPORAL_ADDRESS'], TEMPORAL_DEFAULT_ADDRESS),
      namespace: nonEmptyOrFallback(process.env['TEMPORAL_NAMESPACE'], TEMPORAL_DEFAULT_NAMESPACE),
    };
  }

  private async ensureClient(): Promise<{
    readonly client: Client;
    readonly namespace: string;
  }> {
    const { address, namespace } = this.getConfig();
    if (this.connection === undefined || this.client === undefined) {
      try {
        this.connection = await Connection.connect({ address, ...temporalTlsOptions(address) });
        this.client = new Client({
          connection: this.connection,
          namespace,
        });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        throw new ServiceUnavailableException(
          `Temporal server unreachable at ${address}: ${message}`
        );
      }
    }

    if (!this.namespaceVerified) {
      try {
        try {
          await this.connection.workflowService.describeNamespace({ namespace });
        } catch (error: unknown) {
          if (!isNamespaceNotFoundError(error)) {
            throw error;
          }
          try {
            await this.connection.workflowService.registerNamespace({
              namespace,
              workflowExecutionRetentionPeriod: NAMESPACE_RETENTION_PERIOD,
            });
          } catch (regError: unknown) {
            if (!isNamespaceAlreadyExistsError(regError)) {
              throw regError;
            }
          }
        }
        this.namespaceVerified = true;
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        throw new ServiceUnavailableException(
          `Temporal namespace "${namespace}" setup failed: ${message}`
        );
      }
    }

    return { client: this.client, namespace };
  }

  async queueDashboardIncident(payload: StartIncidentWorkflowPayload): Promise<string> {
    const pool = this.database.getClient().pool;
    this.quotas ??= new PostgresQuotaStore(
      pool,
      () => JSON.parse(process.env['NEXUS_QUOTAS_JSON'] ?? '{}') as unknown
    );
    try {
      await this.quotas.reserve(
        payload.organizationId,
        'execution:' + payload.executionId,
        'executions',
        1
      );
      const serviceProof = issueServiceProof(payload, {
        ...process.env,
        SERVICE_SIGNING_PRIVATE_KEY_PEM: process.env['SERVICE_SIGNING_PRIVATE_KEY_PEM']?.replace(
          /\\n/g,
          '\n'
        ),
      });
      if (serviceProof === undefined) throw new ServiceUnavailableException();
      await pool.query('INSERT INTO nexus_private.dashboard_jobs(id,payload) VALUES ($1,$2)', [
        payload.executionId,
        { ...payload, serviceProof },
      ]);
      return 'dashboard-' + payload.executionId;
    } catch (error) {
      if (error instanceof QuotaExceededError)
        throw new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      throw new ServiceUnavailableException('Dashboard relay unavailable');
    }
  }
  async startIncidentInvestigationWorkflow(
    payload: StartIncidentWorkflowPayload,
    rejectDuplicate = false
  ): Promise<StartedTemporalWorkflowHandle> {
    this.quotas ??= new PostgresQuotaStore(
      this.database.getClient().pool,
      () => JSON.parse(process.env['NEXUS_QUOTAS_JSON'] ?? '{}') as unknown
    );
    try {
      await this.quotas.reserve(
        payload.organizationId,
        'execution:' + payload.executionId,
        'executions',
        1
      );
    } catch (error) {
      if (error instanceof QuotaExceededError)
        throw new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      throw new ServiceUnavailableException('Execution quota service unavailable');
    }
    const { client, namespace } = await this.ensureClient();
    const workflowId = nonEmptyOrFallback(
      payload.workflowId,
      `incident-${payload.organizationId.slice(0, 8)}-${payload.executionId}`
    );

    const { result } = await this.observability.withExecutionSpan(
      'workflow.start',
      {
        executionId: payload.executionId,
        organizationId: payload.organizationId,
        riskLevel: payload.severity,
        actorType: 'user',
      },
      async (span) => {
        const propagatedHeaders = injectW3CTraceHeaders({}, span.traceparent);
        const enrichedPayload: StartIncidentWorkflowPayload = {
          ...payload,
          traceHeaders: propagatedHeaders,
          serviceProof: issueServiceProof(payload, process.env),
        };

        try {
          const handle = await client.workflow.start(TEMPORAL_INCIDENT_WORKFLOW, {
            taskQueue: TEMPORAL_INCIDENT_TASK_QUEUE,
            workflowId,
            args: [enrichedPayload],
            ...(rejectDuplicate ? { workflowIdReusePolicy: 'REJECT_DUPLICATE' as const } : {}),
          });

          return {
            workflowId: handle.workflowId,
            runId: handle.firstExecutionRunId,
            namespace,
            taskQueue: TEMPORAL_INCIDENT_TASK_QUEUE,
          };
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : String(error);
          throw new ServiceUnavailableException(
            `Failed to start Temporal workflow "${TEMPORAL_INCIDENT_WORKFLOW}": ${message}`
          );
        }
      },
      payload.traceHeaders
    );

    return result;
  }

  async inspectA2AWorkflow(workflowId: string): Promise<{ state: string; result?: unknown }> {
    const { client } = await this.ensureClient();
    const handle = client.workflow.getHandle(workflowId);
    const description = await handle.describe();
    return {
      state: description.status.name,
      ...(description.status.name === 'COMPLETED' ? { result: await handle.result() } : {}),
    };
  }
  async cancelA2AWorkflow(workflowId: string): Promise<void> {
    const { client } = await this.ensureClient();
    await client.workflow.getHandle(workflowId).cancel();
  }

  async getWorkflowResult<TResult = unknown>(workflowId: string): Promise<TResult> {
    const { client } = await this.ensureClient();
    const handle = client.workflow.getHandle(workflowId);
    return (await handle.result()) as TResult;
  }

  async signalApprovalDecision(
    workflowId: string,
    payload: {
      readonly organizationId?: string | undefined;
      readonly executionId?: string | undefined;
      readonly planId?: string | undefined;
      readonly planVersion?: string | undefined;
      readonly decidedAt?: string | undefined;
      readonly expiresAt?: string | undefined;
      readonly approvalId: string;
      readonly decision: 'approve' | 'reject' | 'expired';
      readonly decidedBy: string;
      readonly comment?: string | undefined;
    }
  ): Promise<void> {
    const { client } = await this.ensureClient();
    await this.observability.withExecutionSpan(
      'approval.wait',
      {
        actorType: 'user',
      },
      async (span) => {
        span.addEvent(payload.decision === 'approve' ? 'approve' : 'reject', {
          approvalId: payload.approvalId,
          decidedBy: payload.decidedBy,
        });
        try {
          const handle = client.workflow.getHandle(workflowId);
          await handle.signal('approvalDecision', payload);
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : String(error);
          throw new ServiceUnavailableException(
            `Failed to signal Temporal workflow "${workflowId}": ${message}`
          );
        }
      }
    );
  }

  /**
   * Signal an active Temporal workflow with checkpoint resume context, or restart
   * IncidentInvestigationWorkflow if no running workflow exists in Temporal.
   */
  async resumeOrRestartWorkflow(
    payload: ResumeOrRestartWorkflowPayload
  ): Promise<TemporalResumeOutcome> {
    const { client, namespace } = await this.ensureClient();
    const workflowId = nonEmptyOrFallback(
      payload.workflowId,
      `incident-${payload.organizationId.slice(0, 8)}-${payload.executionId}`
    );

    const handle = client.workflow.getHandle(workflowId);
    let isRunning = false;
    let existingRunId = '';

    try {
      const description = await handle.describe();
      isRunning = description.status.name === 'RUNNING';
      existingRunId = description.runId;
    } catch (error: unknown) {
      if (!isWorkflowNotFoundOrClosedError(error)) {
        const message = error instanceof Error ? error.message : String(error);
        throw new ServiceUnavailableException(
          `Failed to inspect Temporal workflow "${workflowId}": ${message}`
        );
      }
    }

    if (isRunning) {
      try {
        await handle.signal('checkpointResume', {
          executionId: payload.executionId,
          resumedFrom: payload.resumedFrom,
          resumeCount: payload.resumeCount,
          reason: payload.reason,
          ...(payload.workerId !== undefined && payload.workerId !== null
            ? { workerId: payload.workerId }
            : {}),
          pendingStepsRemaining: [...payload.pendingStepsRemaining],
        });
        return {
          mode: 'signaled',
          workflowId,
          runId: existingRunId,
          namespace,
          taskQueue: TEMPORAL_INCIDENT_TASK_QUEUE,
        };
      } catch (error: unknown) {
        if (!isWorkflowNotFoundOrClosedError(error)) {
          const message = error instanceof Error ? error.message : String(error);
          throw new ServiceUnavailableException(
            `Failed to signal Temporal workflow "${workflowId}": ${message}`
          );
        }
      }
    }

    const started = await this.startIncidentInvestigationWorkflow({
      workflowId,
      executionId: payload.executionId,
      incidentId: nonEmptyOrFallback(payload.incidentId, payload.executionId),
      organizationId: payload.organizationId,
      title: nonEmptyOrFallback(payload.title, `Resumed execution ${payload.executionId}`),
      description: nonEmptyOrFallback(
        payload.description,
        `Checkpoint resume #${payload.resumeCount} (${payload.reason})`
      ),
      severity: payload.severity ?? 'medium',
      affectedServices:
        payload.affectedServices !== undefined && payload.affectedServices.length > 0
          ? payload.affectedServices
          : ['platform'],
      workflowVersionId: payload.workflowVersionId,
      traceHeaders: payload.traceHeaders,
    });

    return {
      mode: 'restarted',
      workflowId: started.workflowId,
      runId: started.runId,
      namespace: started.namespace,
      taskQueue: started.taskQueue,
    };
  }

  async onModuleDestroy(): Promise<void> {
    if (this.connection !== undefined) {
      await this.connection.close().catch(() => undefined);
      this.connection = undefined;
      this.client = undefined;
      this.namespaceVerified = false;
    }
  }
}
