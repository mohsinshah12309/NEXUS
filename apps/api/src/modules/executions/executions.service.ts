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
  ExecutionCostBreakdownResponseDTO,
  ExecutionDetailsResponseDTO,
  ExecutionHistoryItemResponseDTO,
  ExecutionResponseDTO,
  ExecutionSearchResponseDTO,
  ExecutionStatsQueryDTO,
  ExecutionStatsResponseDTO,
  ExecutionStepResponseDTO,
  ListExecutionsQueryDTO,
  PruneExecutionRetentionResponseDTO,
  RecordExecutionStepRequestDTO,
  SearchExecutionsQueryDTO,
  UpdateExecutionStatusRequestDTO,
} from '@nexus/contracts';
import {
  type ExportedTraceJson,
  Observability,
  type RecordedSpanRecord,
  TraceStore,
  buildDistributedTraceReport,
  classifySpanCategory,
} from '@nexus/observability';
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
import { BudgetsService } from '../costs/budgets.service';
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
    @Optional() private readonly dlqService?: DlqService,
    @Optional() private readonly budgetsService?: BudgetsService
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
    if (this.budgetsService !== undefined) {
      await this.budgetsService.assertCanStartExecution({
        organizationId,
        agentId: effectiveAgentId,
        actorUserId: params.user?.userId,
        actorEmail:
          params.user?.email ??
          (params.agent !== undefined ? `agent:${params.agent.agentId}` : undefined),
      });
    }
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
    includeDeleted = false,
    pagination?: { readonly page?: number | undefined; readonly limit?: number | undefined }
  ): Promise<{
    readonly items: readonly ExecutionStepResponseDTO[];
    readonly page: number;
    readonly limit: number;
    readonly total: number;
    readonly totalPages: number;
  }> {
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
    const page = pagination?.page ?? 1;
    const limit = pagination?.limit ?? 20;
    const offset = Math.max(0, (page - 1) * limit);
    const paged = steps.slice(offset, offset + limit).map(toStepResponse);
    return {
      items: paged,
      page,
      limit,
      total: steps.length,
      totalPages: Math.max(1, Math.ceil(steps.length / limit)),
    };
  }

  async searchExecutions(
    organizationId: string,
    query: SearchExecutionsQueryDTO
  ): Promise<ExecutionSearchResponseDTO> {
    const result = await this.executionsStore.searchExecutionsScoped({
      organizationId,
      query: query.q,
      agentId: query.agentId,
      status: query.status,
      from: query.from !== undefined ? new Date(query.from) : undefined,
      to: query.to !== undefined ? new Date(query.to) : undefined,
      includeDeleted: query.includeDeleted,
      page: query.page,
      limit: query.limit,
    });

    return {
      organizationId,
      query: query.q ?? '',
      page: query.page,
      limit: query.limit,
      total: result.total,
      totalPages: Math.max(1, Math.ceil(result.total / query.limit)),
      items: result.items.map((match) => ({
        ...toExecutionResponse(match.record),
        matchedStepCount: match.matchedStepCount,
        matchedSnippet: match.matchedSnippet,
      })),
    };
  }

  async getExecutionStats(
    organizationId: string,
    query: ExecutionStatsQueryDTO
  ): Promise<ExecutionStatsResponseDTO> {
    return this.executionsStore.getExecutionStatsScoped({
      organizationId,
      agentId: query.agentId,
      from: query.from !== undefined ? new Date(query.from) : undefined,
      to: query.to !== undefined ? new Date(query.to) : undefined,
    });
  }

  async getExecutionTraceJson(
    organizationId: string,
    executionId: string
  ): Promise<ExportedTraceJson> {
    const record = await this.executionsStore.findExecutionByIdScoped(
      organizationId,
      executionId,
      true
    );
    if (record === undefined) {
      return this.getRelayTrace(organizationId, executionId);
    }

    const fromGlobal = this.observability.getTraceStore().exportTraceJson(executionId, {
      organizationId,
    });
    if (fromGlobal !== undefined) {
      return fromGlobal;
    }

    const steps = await this.executionsStore.listStepsByExecutionScoped(
      organizationId,
      executionId
    );
    const traceId = executionId.replace(/-/g, '').padEnd(32, '0').slice(0, 32);
    const rootSpanId = traceId.slice(0, 16);
    const startMs = record.startedAt.getTime();
    const endMs =
      record.completedAt !== null
        ? record.completedAt.getTime()
        : startMs +
          Math.max(
            1,
            steps.reduce((acc, s) => acc + Math.max(1, s.durationMs), 0)
          );

    const syntheticStore = new TraceStore();
    const rootSpan: RecordedSpanRecord = {
      spanId: rootSpanId,
      traceId,
      name: 'workflow.start',
      category: 'orchestration',
      startTimeMs: startMs,
      endTimeMs: endMs,
      durationMs: Math.max(0, endMs - startMs),
      status: record.status === 'failed' ? 'ERROR' : 'OK',
      executionId: record.id,
      ...(record.agentId !== null ? { agentId: record.agentId } : {}),
      organizationId: record.organizationId,
      attributes: { executionId: record.id, workflowVersionId: record.workflowVersionId },
      events: [],
      links: [],
    };
    syntheticStore.recordSpan(rootSpan);

    let cursorMs = startMs;
    steps.forEach((step, idx) => {
      const dur = Math.max(1, step.durationMs);
      const stepStart = Math.max(cursorMs, step.createdAt.getTime());
      const stepEnd = stepStart + dur;
      cursorMs = stepEnd;
      const spanId = `${traceId.slice(0, 12)}${String(idx + 1).padStart(4, '0')}`;
      syntheticStore.recordSpan({
        spanId,
        traceId,
        parentSpanId: rootSpanId,
        name: step.stepName,
        category: classifySpanCategory(step.stepName),
        startTimeMs: stepStart,
        endTimeMs: stepEnd,
        durationMs: dur,
        status: step.status === 'failed' ? 'ERROR' : 'OK',
        ...(step.error !== null ? { errorMessage: step.error } : {}),
        executionId: record.id,
        agentId: step.agentId,
        ...(step.toolId !== null ? { toolId: step.toolId } : {}),
        organizationId: record.organizationId,
        attributes: { stepName: step.stepName, retryCount: step.retryCount },
        events: [],
        links: [],
      });
    });

    const exported = syntheticStore.exportTraceJson(traceId, { organizationId });
    if (exported !== undefined) {
      return exported;
    }

    const fallbackReport = buildDistributedTraceReport([rootSpan]);
    if (fallbackReport === undefined) {
      throw new NotFoundException(`Trace unavailable for execution "${executionId}"`);
    }
    return {
      format: 'nexus-otel-trace-v1',
      exportedAt: new Date().toISOString(),
      report: fallbackReport,
      resourceSpans: [],
    };
  }

  private async getRelayTrace(
    organizationId: string,
    executionId: string
  ): Promise<ExportedTraceJson> {
    const events = await this.executionsStore.listRelayTraceEvents(organizationId, executionId);
    const traceId = executionId.replace(/-/g, '').padEnd(32, '0').slice(0, 32);
    const store = new TraceStore();
    events.forEach(({ name, at }, idx) => {
      const time = at.getTime();
      store.recordSpan({
        traceId,
        spanId: traceId.slice(0, 12) + (idx + 1).toString(16).padStart(4, '0'),
        name,
        category: 'orchestration',
        startTimeMs: time,
        endTimeMs: time,
        durationMs: 0,
        status: 'OK',
        executionId,
        organizationId,
        attributes: { 'nexus.evidence.source': 'incident_receipts' },
        events: [],
        links: [],
      });
    });
    const exported = store.exportTraceJson(traceId, { organizationId });
    if (exported === undefined) throw new NotFoundException(`Execution "${executionId}" not found`);
    return exported;
  }

  async getExecutionCostBreakdown(
    organizationId: string,
    executionId: string
  ): Promise<ExecutionCostBreakdownResponseDTO> {
    const record = await this.executionsStore.findExecutionByIdScoped(
      organizationId,
      executionId,
      true
    );
    if (record === undefined) {
      throw new NotFoundException(`Execution "${executionId}" not found`);
    }

    const steps = await this.executionsStore.listStepsByExecutionScoped(
      organizationId,
      executionId
    );
    const totalDurationMs = steps.reduce((sum, s) => sum + Math.max(0, s.durationMs), 0);
    const totalRecorded = Number(record.totalCost.toFixed(4));
    // Proportional deterministic attribution when step cost split is derived from duration/category + recorded total
    const infrastructureCost = Number(Math.min(totalRecorded, steps.length * 0.0005).toFixed(4));
    const remainingAfterInfra = Math.max(0, totalRecorded - infrastructureCost);
    const toolMs = steps
      .filter((s) => s.toolId !== null || classifySpanCategory(s.stepName) === 'tool')
      .reduce((sum, s) => sum + Math.max(1, s.durationMs), 0);
    const llmMs = steps
      .filter((s) => s.toolId === null && classifySpanCategory(s.stepName) !== 'tool')
      .reduce((sum, s) => sum + Math.max(1, s.durationMs), 0);
    const activeMs = Math.max(1, toolMs + llmMs);
    const toolShare = record.totalTokens > 0 && llmMs === 0 ? 0.35 : toolMs / activeMs;
    const toolCost = Number((remainingAfterInfra * toolShare).toFixed(4));
    const llmCost = Number(Math.max(0, remainingAfterInfra - toolCost).toFixed(4));
    const total = Number((llmCost + toolCost + infrastructureCost).toFixed(4));

    return {
      executionId: record.id,
      organizationId: record.organizationId,
      currency: 'USD',
      llmCost,
      toolCost,
      infrastructureCost,
      total: totalRecorded > 0 && totalDurationMs >= 0 ? total : 0,
      totalTokens: record.totalTokens,
      stepCount: steps.length,
    };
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
