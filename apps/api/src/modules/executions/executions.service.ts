/**
 * @nexus/api - Execution History Persistence Service
 * Phase 32: Immutable Step Recording, History Queries, JSON/CSV Export, Retention & Soft Delete
 */

import crypto from 'node:crypto';

import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';

import type {
  CreateExecutionRequestDTO,
  ExecutionDetailsResponseDTO,
  ExecutionHistoryItemResponseDTO,
  ExecutionResponseDTO,
  ExecutionStepResponseDTO,
  ListExecutionsQueryDTO,
  PruneExecutionRetentionResponseDTO,
  RecordExecutionStepRequestDTO,
  UpdateExecutionStatusRequestDTO,
} from '@nexus/contracts';
import { Observability } from '@nexus/observability';
import {
  type AgentIdentityContext,
  type AuthenticatedUser,
  DEFAULT_MAX_EXECUTION_RETRIES,
  asExecutionId,
  asOrganizationId,
  asWorkflowVersionId,
} from '@nexus/shared';

import { escapeCsvCell } from '../../common/csv';
import { AuditService } from '../audit/audit.service';
import { DlqService } from '../dlq/dlq.service';
import { OrganizationsStore } from '../organizations/organizations.store';
import { WorkflowsService } from '../workflows/workflows.service';

import {
  type ExecutionHistoryRecord,
  type ExecutionStepHistoryRecord,
  ExecutionsStore,
} from './executions.store';

export const DEFAULT_EXECUTION_RETENTION_DAYS = 90;

export interface ExecutionCreatedWithTrace extends ExecutionResponseDTO {
  readonly agentId?: string | undefined;
  readonly traceSpanId: string;
}

export interface ExecutionExportResult {
  readonly format: 'json' | 'csv';
  readonly filename: string;
  readonly contentType: string;
  readonly body: string;
}

function toExecutionResponse(record: ExecutionHistoryRecord): ExecutionHistoryItemResponseDTO {
  return {
    id: record.id,
    workflowVersionId: record.workflowVersionId,
    organizationId: record.organizationId,
    status: record.status,
    startedAt: record.startedAt.toISOString(),
    ...(record.completedAt !== null ? { completedAt: record.completedAt.toISOString() } : {}),
    totalCost: record.totalCost,
    totalTokens: record.totalTokens,
    agentId: record.agentId,
    input: { ...record.input },
    deletedAt: record.deletedAt !== null ? record.deletedAt.toISOString() : null,
  };
}

function toStepResponse(record: ExecutionStepHistoryRecord): ExecutionStepResponseDTO {
  return {
    id: record.id,
    executionId: record.executionId,
    organizationId: record.organizationId,
    stepName: record.stepName,
    agentId: record.agentId,
    toolId: record.toolId,
    input: record.input,
    output: record.output,
    status: record.status,
    durationMs: record.durationMs,
    retryCount: record.retryCount,
    error: record.error,
    createdAt: record.createdAt.toISOString(),
  };
}

export function serializeExecutionHistoryToCsv(details: ExecutionDetailsResponseDTO): string {
  const header = [
    'executionId',
    'organizationId',
    'workflowVersionId',
    'executionStatus',
    'stepId',
    'stepName',
    'agentId',
    'toolId',
    'stepStatus',
    'durationMs',
    'retryCount',
    'error',
    'input',
    'output',
    'createdAt',
  ].join(',');

  if (details.steps.length === 0) {
    return `${header}\n`;
  }

  const rows = details.steps.map((step) =>
    [
      details.id,
      details.organizationId,
      details.workflowVersionId,
      details.status,
      step.id,
      step.stepName,
      step.agentId,
      step.toolId ?? '',
      step.status,
      step.durationMs,
      step.retryCount,
      step.error ?? '',
      step.input,
      step.output,
      step.createdAt,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return `${header}\n${rows.join('\n')}\n`;
}

@Injectable()
export class ExecutionsService {
  private readonly observability = new Observability();

  constructor(
    private readonly executionsStore: ExecutionsStore,
    private readonly workflowsService: WorkflowsService,
    private readonly auditService: AuditService,
    @Optional() private readonly organizationsStore?: OrganizationsStore,
    @Optional() private readonly dlqService?: DlqService
  ) {}

  async createExecution(params: {
    readonly user?: AuthenticatedUser | undefined;
    readonly agent?: AgentIdentityContext | undefined;
    readonly dto: CreateExecutionRequestDTO;
  }): Promise<ExecutionCreatedWithTrace> {
    const organizationId = params.agent?.organizationId ?? params.user?.organizationId ?? '';

    if (
      params.agent !== undefined &&
      params.dto.agentId !== undefined &&
      params.dto.agentId !== params.agent.agentId
    ) {
      const reason = `Agent impersonation denied: agent "${params.agent.agentId}" cannot start execution as "${params.dto.agentId}"`;
      await this.auditService.recordPermissionDenied({
        organizationId: params.agent.organizationId,
        actorUserId: null,
        actorEmail: `agent:${params.agent.agentId}`,
        action: 'POST',
        resource: '/api/v1/executions',
        requiredPermission: 'executions:write',
        reason,
      });
      throw new ForbiddenException(reason);
    }

    const workflowVersion = await this.workflowsService.assertWorkflowVersionExists(
      organizationId,
      params.dto.workflowVersionId
    );

    const effectiveAgentId = params.agent?.agentId ?? params.dto.agentId;
    const executionId = crypto.randomUUID();

    const { result, span } = await this.observability.withAgentSpan(
      'execution.create',
      {
        executionId: asExecutionId(executionId),
        workflowId: workflowVersion.workflowId,
        workflowVersionId: asWorkflowVersionId(workflowVersion.id),
        organizationId: asOrganizationId(organizationId),
        agentId: effectiveAgentId,
        credentialId: params.agent?.credentialId,
        actorType: params.agent !== undefined ? 'agent' : 'user',
      },
      async () =>
        this.executionsStore.createExecutionScoped({
          id: executionId,
          organizationId,
          workflowVersionId: workflowVersion.id,
          agentId: effectiveAgentId ?? null,
          status: 'pending',
          input: params.dto.input,
        })
    );

    return {
      id: result.id,
      workflowVersionId: result.workflowVersionId,
      organizationId: result.organizationId,
      status: result.status,
      startedAt: result.startedAt.toISOString(),
      totalCost: result.totalCost,
      totalTokens: result.totalTokens,
      ...(effectiveAgentId !== undefined ? { agentId: effectiveAgentId } : {}),
      traceSpanId: span.id,
    };
  }

  async listExecutions(
    organizationId: string,
    query: ListExecutionsQueryDTO
  ): Promise<readonly ExecutionHistoryItemResponseDTO[]> {
    const from = query.from !== undefined ? new Date(query.from) : undefined;
    const to = query.to !== undefined ? new Date(query.to) : undefined;

    if (from !== undefined && to !== undefined && from.getTime() > to.getTime()) {
      throw new BadRequestException('"from" timestamp must be earlier than or equal to "to"');
    }

    const rows = await this.executionsStore.listExecutionsScoped({
      organizationId,
      agentId: query.agentId,
      workflowVersionId: query.workflowVersionId,
      status: query.status,
      from,
      to,
      includeDeleted: query.includeDeleted,
      limit: query.limit,
    });

    return rows.map(toExecutionResponse);
  }

  async getExecutionDetails(
    organizationId: string,
    executionId: string,
    includeDeleted = false
  ): Promise<ExecutionDetailsResponseDTO> {
    const record = await this.executionsStore.findExecutionByIdScoped(
      organizationId,
      executionId,
      includeDeleted
    );
    if (record === undefined) {
      throw new NotFoundException(`Execution "${executionId}" not found`);
    }

    const steps = await this.executionsStore.listStepsByExecutionScoped(
      organizationId,
      executionId
    );
    return {
      ...toExecutionResponse(record),
      steps: steps.map(toStepResponse),
    };
  }

  async appendStep(
    organizationId: string,
    executionId: string,
    dto: RecordExecutionStepRequestDTO
  ): Promise<ExecutionStepResponseDTO> {
    const created = await this.executionsStore.appendImmutableStepScoped({
      executionId,
      organizationId,
      stepName: dto.stepName,
      agentId: dto.agentId,
      toolId: dto.toolId ?? null,
      input: dto.input,
      output: dto.output,
      status: dto.status,
      durationMs: dto.durationMs,
      retryCount: dto.retryCount,
      error: dto.error ?? null,
      costUsd: dto.costUsd,
      tokens: dto.tokens,
    });

    if (created === undefined) {
      throw new NotFoundException(
        `Active execution "${executionId}" not found for recording immutable step`
      );
    }

    if (
      dto.status === 'failed' &&
      dto.retryCount >= DEFAULT_MAX_EXECUTION_RETRIES &&
      this.dlqService !== undefined
    ) {
      await this.dlqService.enqueueFailedExecution({
        organizationId,
        dto: {
          executionId,
          agentId: dto.agentId,
          ...(dto.toolId !== undefined ? { toolId: dto.toolId } : {}),
          errorType: 'max_retries_exhausted',
          failureReason: dto.error ?? `Step "${dto.stepName}" exhausted ${dto.retryCount} retries`,
          retryCount: dto.retryCount,
          maxRetries: DEFAULT_MAX_EXECUTION_RETRIES,
          metadata: { stepName: dto.stepName, stepId: created.id },
        },
      });
    }

    return toStepResponse(created);
  }

  async listSteps(
    organizationId: string,
    executionId: string,
    includeDeleted = false
  ): Promise<readonly ExecutionStepResponseDTO[]> {
    const record = await this.executionsStore.findExecutionByIdScoped(
      organizationId,
      executionId,
      includeDeleted
    );
    if (record === undefined) {
      throw new NotFoundException(`Execution "${executionId}" not found`);
    }

    const steps = await this.executionsStore.listStepsByExecutionScoped(
      organizationId,
      executionId
    );
    return steps.map(toStepResponse);
  }

  async updateExecutionStatus(
    organizationId: string,
    executionId: string,
    dto: UpdateExecutionStatusRequestDTO
  ): Promise<ExecutionHistoryItemResponseDTO> {
    const updated = await this.executionsStore.updateExecutionStatusScoped({
      organizationId,
      executionId,
      status: dto.status,
      totalCost: dto.totalCost,
      totalTokens: dto.totalTokens,
    });

    if (updated === undefined) {
      throw new NotFoundException(`Active execution "${executionId}" not found`);
    }

    return toExecutionResponse(updated);
  }

  async exportExecutionHistory(
    organizationId: string,
    executionId: string,
    format: 'json' | 'csv',
    includeDeleted = true
  ): Promise<ExecutionExportResult> {
    const details = await this.getExecutionDetails(organizationId, executionId, includeDeleted);
    if (format === 'csv') {
      return {
        format: 'csv',
        filename: `execution-${executionId}-history.csv`,
        contentType: 'text/csv; charset=utf-8',
        body: serializeExecutionHistoryToCsv(details),
      };
    }

    return {
      format: 'json',
      filename: `execution-${executionId}-history.json`,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(details, null, 2),
    };
  }

  async softDeleteExecution(params: {
    readonly user: AuthenticatedUser;
    readonly executionId: string;
    readonly ipAddress?: string | undefined;
  }): Promise<ExecutionHistoryItemResponseDTO> {
    const softDeleted = await this.executionsStore.softDeleteExecutionScoped(
      params.user.organizationId,
      params.executionId,
      new Date()
    );
    if (softDeleted === undefined) {
      throw new NotFoundException(`Execution "${params.executionId}" not found or already deleted`);
    }

    await this.auditService.recordSecurityEvent({
      organizationId: params.user.organizationId,
      actorUserId: params.user.userId,
      actorEmail: params.user.email,
      action: 'EXECUTION_SOFT_DELETED',
      resource: `executions/${params.executionId}`,
      requiredPermission: 'executions:write',
      outcome: 'allowed',
      reason: `Soft deleted execution "${params.executionId}" for compliance retention`,
      ipAddress: params.ipAddress ?? null,
    });

    return toExecutionResponse(softDeleted);
  }

  async pruneByRetentionPolicy(params: {
    readonly user: AuthenticatedUser;
    readonly dryRun: boolean;
    readonly ipAddress?: string | undefined;
  }): Promise<PruneExecutionRetentionResponseDTO> {
    let retentionDays = DEFAULT_EXECUTION_RETENTION_DAYS;
    if (this.organizationsStore !== undefined) {
      const org = await this.organizationsStore.findOrganizationByIdScoped(
        params.user.organizationId
      );
      if (org?.settings.retentionDays !== undefined) {
        retentionDays = org.settings.retentionDays;
      }
    }

    const cutoffDate = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
    const prunedCount = await this.executionsStore.pruneExpiredExecutionsScoped(
      params.user.organizationId,
      cutoffDate,
      params.dryRun
    );

    await this.auditService.recordSecurityEvent({
      organizationId: params.user.organizationId,
      actorUserId: params.user.userId,
      actorEmail: params.user.email,
      action: 'EXECUTION_RETENTION_PRUNED',
      resource: 'executions',
      requiredPermission: 'settings:write',
      outcome: 'allowed',
      reason: `Execution history retention (${retentionDays}d, dryRun=${params.dryRun}) matched ${prunedCount} executions`,
      ipAddress: params.ipAddress ?? null,
    });

    return {
      organizationId: params.user.organizationId,
      retentionDays,
      cutoffDate: cutoffDate.toISOString(),
      prunedCount,
      dryRun: params.dryRun,
    };
  }
}
