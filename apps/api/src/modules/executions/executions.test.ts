import 'reflect-metadata';
import crypto from 'node:crypto';

import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { getGlobalTraceStore } from '@nexus/observability';
import { InMemoryIdempotencyStore, type AuthenticatedUser } from '@nexus/shared';

import type { AuditService } from '../audit/audit.service';
import type { OrganizationsStore } from '../organizations/organizations.store';
import type { TemporalService } from '../temporal/temporal.service';
import type { WorkflowsService } from '../workflows/workflows.service';

import { CheckpointResumeService, MAX_EXECUTION_RESUMES } from './checkpoint-resume.service';
import { ExecutionsController } from './executions.controller';
import { ExecutionsService, serializeExecutionHistoryToCsv } from './executions.service';
import {
  type AppendImmutableStepInput,
  type CreateExecutionRecordInput,
  type ExecutionAggregateStats,
  type ExecutionHistoryRecord,
  type ExecutionSearchMatch,
  type ExecutionStatsFilter,
  type ExecutionStepHistoryRecord,
  ExecutionsStore,
  type ListExecutionsFilter,
  type SearchExecutionsFilter,
  type UpdateExecutionStatusInput,
} from './executions.store';
import { EXECUTION_EXPLORER_RATE_LIMIT, OrgRateLimitGuard } from './org-rate-limit.guard';
import { ReplayService } from './replay.service';

class InMemoryExecutionsStore extends ExecutionsStore {
  readonly executions = new Map<string, ExecutionHistoryRecord>();
  readonly steps: ExecutionStepHistoryRecord[] = [];

  async createExecutionScoped(input: CreateExecutionRecordInput): Promise<ExecutionHistoryRecord> {
    const record: ExecutionHistoryRecord = {
      id: input.id ?? crypto.randomUUID(),
      organizationId: input.organizationId,
      workflowVersionId: input.workflowVersionId,
      agentId: input.agentId ?? null,
      status: input.status ?? 'pending',
      input: input.input ?? {},
      startedAt: new Date(),
      completedAt: null,
      totalCost: 0,
      totalTokens: 0,
      deletedAt: null,
    };
    this.executions.set(record.id, record);
    return record;
  }

  async findExecutionByIdScoped(
    organizationId: string,
    executionId: string,
    includeDeleted = false
  ): Promise<ExecutionHistoryRecord | undefined> {
    const existing = this.executions.get(executionId);
    if (existing === undefined || existing.organizationId !== organizationId) {
      return undefined;
    }
    if (!includeDeleted && existing.deletedAt !== null) {
      return undefined;
    }
    return existing;
  }

  async listExecutionsScoped(
    filter: ListExecutionsFilter
  ): Promise<readonly ExecutionHistoryRecord[]> {
    return [...this.executions.values()]
      .filter((row) => {
        if (row.organizationId !== filter.organizationId) {
          return false;
        }
        if (filter.includeDeleted !== true && row.deletedAt !== null) {
          return false;
        }
        if (filter.agentId !== undefined && row.agentId !== filter.agentId) {
          return false;
        }
        if (
          filter.workflowVersionId !== undefined &&
          row.workflowVersionId !== filter.workflowVersionId
        ) {
          return false;
        }
        if (filter.status !== undefined && row.status !== filter.status) {
          return false;
        }
        if (filter.from !== undefined && row.startedAt.getTime() < filter.from.getTime()) {
          return false;
        }
        if (filter.to !== undefined && row.startedAt.getTime() > filter.to.getTime()) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
      .slice(0, filter.limit ?? 50);
  }

  async updateExecutionStatusScoped(
    input: UpdateExecutionStatusInput
  ): Promise<ExecutionHistoryRecord | undefined> {
    const existing = await this.findExecutionByIdScoped(input.organizationId, input.executionId);
    if (existing === undefined) {
      return undefined;
    }
    const isTerminal =
      input.status === 'completed' || input.status === 'failed' || input.status === 'cancelled';
    const updated: ExecutionHistoryRecord = {
      ...existing,
      status: input.status,
      input: input.input !== undefined ? { ...input.input } : existing.input,
      totalCost: input.totalCost ?? existing.totalCost,
      totalTokens: input.totalTokens ?? existing.totalTokens,
      completedAt: input.completedAt ?? (isTerminal ? new Date() : existing.completedAt),
    };
    this.executions.set(updated.id, updated);
    return updated;
  }

  async appendImmutableStepScoped(
    input: AppendImmutableStepInput
  ): Promise<ExecutionStepHistoryRecord | undefined> {
    const parent = await this.findExecutionByIdScoped(input.organizationId, input.executionId);
    if (parent === undefined) {
      return undefined;
    }

    const step: ExecutionStepHistoryRecord = {
      id: crypto.randomUUID(),
      executionId: input.executionId,
      organizationId: input.organizationId,
      stepName: input.stepName,
      agentId: input.agentId,
      toolId: input.toolId ?? null,
      input: input.input,
      output: input.output,
      status: input.status,
      durationMs: input.durationMs,
      retryCount: input.retryCount,
      error: input.error ?? null,
      createdAt: new Date(Date.now() + this.steps.length),
    };
    this.steps.push(step);

    this.executions.set(parent.id, {
      ...parent,
      totalCost: Number((parent.totalCost + (input.costUsd ?? 0)).toFixed(6)),
      totalTokens: parent.totalTokens + (input.tokens ?? 0),
    });

    return step;
  }

  async listStepsByExecutionScoped(
    organizationId: string,
    executionId: string
  ): Promise<readonly ExecutionStepHistoryRecord[]> {
    return this.steps.filter(
      (step) => step.organizationId === organizationId && step.executionId === executionId
    );
  }

  async softDeleteExecutionScoped(
    organizationId: string,
    executionId: string,
    deletedAt: Date = new Date()
  ): Promise<ExecutionHistoryRecord | undefined> {
    const existing = await this.findExecutionByIdScoped(organizationId, executionId);
    if (existing === undefined) {
      return undefined;
    }
    const softDeleted: ExecutionHistoryRecord = {
      ...existing,
      deletedAt,
    };
    this.executions.set(softDeleted.id, softDeleted);
    return softDeleted;
  }

  async pruneExpiredExecutionsScoped(
    organizationId: string,
    cutoffDate: Date,
    dryRun: boolean
  ): Promise<number> {
    let count = 0;
    for (const [id, row] of this.executions.entries()) {
      if (
        row.organizationId === organizationId &&
        row.deletedAt === null &&
        row.startedAt.getTime() < cutoffDate.getTime()
      ) {
        count += 1;
        if (!dryRun) {
          this.executions.set(id, { ...row, deletedAt: new Date() });
        }
      }
    }
    return count;
  }

  async searchExecutionsScoped(filter: SearchExecutionsFilter): Promise<{
    readonly items: readonly ExecutionSearchMatch[];
    readonly total: number;
  }> {
    const keyword = (filter.query ?? '').trim().toLowerCase();
    const candidates = [...this.executions.values()]
      .filter((row) => {
        if (row.organizationId !== filter.organizationId) {
          return false;
        }
        if (filter.includeDeleted !== true && row.deletedAt !== null) {
          return false;
        }
        if (filter.agentId !== undefined && row.agentId !== filter.agentId) {
          return false;
        }
        if (filter.status !== undefined && row.status !== filter.status) {
          return false;
        }
        if (filter.from !== undefined && row.startedAt.getTime() < filter.from.getTime()) {
          return false;
        }
        if (filter.to !== undefined && row.startedAt.getTime() > filter.to.getTime()) {
          return false;
        }
        if (keyword.length === 0) {
          return true;
        }
        if (JSON.stringify(row.input).toLowerCase().includes(keyword)) {
          return true;
        }
        return this.steps.some(
          (step) =>
            step.executionId === row.id &&
            step.organizationId === filter.organizationId &&
            (step.stepName.toLowerCase().includes(keyword) ||
              JSON.stringify(step.input ?? {})
                .toLowerCase()
                .includes(keyword) ||
              JSON.stringify(step.output ?? {})
                .toLowerCase()
                .includes(keyword) ||
              (step.error?.toLowerCase().includes(keyword) ?? false))
        );
      })
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());

    const total = candidates.length;
    const offset = Math.max(0, (filter.page - 1) * filter.limit);
    const paged = candidates.slice(offset, offset + filter.limit);
    return {
      total,
      items: paged.map((record) => {
        const matchedSteps = this.steps.filter(
          (step) =>
            step.executionId === record.id &&
            step.organizationId === filter.organizationId &&
            (keyword.length === 0 ||
              step.stepName.toLowerCase().includes(keyword) ||
              JSON.stringify(step.input ?? {})
                .toLowerCase()
                .includes(keyword) ||
              JSON.stringify(step.output ?? {})
                .toLowerCase()
                .includes(keyword) ||
              (step.error?.toLowerCase().includes(keyword) ?? false))
        );
        const firstStep = matchedSteps[0];
        return {
          record,
          matchedStepCount: matchedSteps.length,
          matchedSnippet:
            keyword.length === 0
              ? null
              : firstStep !== undefined
                ? `${firstStep.stepName}: ${firstStep.error ?? JSON.stringify(firstStep.output ?? firstStep.input ?? {})}`
                : JSON.stringify(record.input),
        };
      }),
    };
  }

  async getExecutionStatsScoped(filter: ExecutionStatsFilter): Promise<ExecutionAggregateStats> {
    const rows = [...this.executions.values()].filter((row) => {
      if (row.organizationId !== filter.organizationId || row.deletedAt !== null) {
        return false;
      }
      if (filter.agentId !== undefined && row.agentId !== filter.agentId) {
        return false;
      }
      if (filter.from !== undefined && row.startedAt.getTime() < filter.from.getTime()) {
        return false;
      }
      if (filter.to !== undefined && row.startedAt.getTime() > filter.to.getTime()) {
        return false;
      }
      return true;
    });

    let completedCount = 0;
    let failedCount = 0;
    let runningCount = 0;
    let pendingApprovalCount = 0;
    let durationSum = 0;
    let durationSamples = 0;
    let totalCost = 0;
    let totalTokens = 0;

    for (const row of rows) {
      totalCost += row.totalCost;
      totalTokens += row.totalTokens;
      if (row.status === 'completed') completedCount += 1;
      else if (row.status === 'failed' || row.status === 'cancelled') failedCount += 1;
      else if (row.status === 'running') runningCount += 1;
      else if (row.status === 'pending') pendingApprovalCount += 1;
      if (row.completedAt !== null) {
        durationSum += Math.max(0, row.completedAt.getTime() - row.startedAt.getTime());
        durationSamples += 1;
      }
    }

    const totalExecutions = rows.length;
    const roundedCost = Number(totalCost.toFixed(4));
    return {
      organizationId: filter.organizationId,
      totalExecutions,
      completedCount,
      failedCount,
      runningCount,
      pendingApprovalCount,
      successRate: totalExecutions > 0 ? Number((completedCount / totalExecutions).toFixed(4)) : 0,
      averageDurationMs: durationSamples > 0 ? Math.round(durationSum / durationSamples) : 0,
      totalCostUsd: roundedCost,
      averageCostUsd: totalExecutions > 0 ? Number((roundedCost / totalExecutions).toFixed(4)) : 0,
      totalTokens,
    };
  }
}

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const WF_VERSION_1 = '33333333-3333-4333-8333-333333333333';
const AGENT_1 = '44444444-4444-4444-8444-444444444444';

const ADMIN_USER: AuthenticatedUser = {
  userId: '55555555-5555-4555-8555-555555555555',
  email: 'admin@nexus.dev',
  organizationId: ORG_A,
  roles: ['org-admin'],
  permissions: ['executions:read', 'executions:write', 'settings:write'],
};

describe('Phase 32 Execution History Persistence unit tests', () => {
  it('persists executions and immutable steps, aggregates totals, blocks agent impersonation, and filters queries', async () => {
    const store = new InMemoryExecutionsStore();
    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'audit-1' });
    const recordPermissionDenied = vi.fn().mockResolvedValue({ id: 'audit-deny' });

    const workflowsService = {
      assertWorkflowVersionExists: vi.fn().mockResolvedValue({
        id: WF_VERSION_1,
        workflowId: '66666666-6666-4666-8666-666666666666',
      }),
    } as unknown as WorkflowsService;

    const service = new ExecutionsService(store, workflowsService, {
      recordSecurityEvent,
      recordPermissionDenied,
    } as unknown as AuditService);

    // Agent impersonation rejected
    await expect(
      service.createExecution({
        agent: {
          agentId: AGENT_1,
          organizationId: ORG_A,
          credentialId: 'cred-1',
          scopes: ['executions:write'],
        },
        dto: {
          workflowVersionId: WF_VERSION_1,
          input: {},
          agentId: '99999999-9999-4999-8999-999999999999',
        },
      })
    ).rejects.toBeInstanceOf(ForbiddenException);

    const created = await service.createExecution({
      user: ADMIN_USER,
      dto: { workflowVersionId: WF_VERSION_1, input: { env: 'prod' }, agentId: AGENT_1 },
    });

    await service.appendStep(ORG_A, created.id, {
      stepName: 'triage',
      agentId: AGENT_1,
      toolId: 'read-logs',
      input: { service: 'api' },
      output: { severity: 'high' },
      status: 'completed',
      durationMs: 120,
      retryCount: 0,
      costUsd: 0.0025,
      tokens: 150,
    });

    await service.appendStep(ORG_A, created.id, {
      stepName: 'restart-service',
      agentId: AGENT_1,
      toolId: 'restart-service',
      input: { service: 'api' },
      output: { ok: false },
      status: 'failed',
      durationMs: 45,
      retryCount: 1,
      error: 'Timeout contacting supervisor',
      costUsd: 0.001,
      tokens: 50,
    });

    await service.updateExecutionStatus(ORG_A, created.id, {
      status: 'failed',
    });

    const details = await service.getExecutionDetails(ORG_A, created.id);
    expect(details.status).toBe('failed');
    expect(details.totalTokens).toBe(200);
    expect(details.totalCost).toBeCloseTo(0.0035, 6);
    expect(details.steps).toHaveLength(2);
    expect(details.steps[0]?.stepName).toBe('triage');
    expect(details.steps[1]?.error).toBe('Timeout contacting supervisor');

    // Tenant isolation prevents cross-org lookup
    await expect(service.getExecutionDetails(ORG_B, created.id)).rejects.toBeInstanceOf(
      NotFoundException
    );

    // Date range validation rejects inverted window
    await expect(
      service.listExecutions(ORG_A, {
        from: '2026-12-10T00:00:00.000Z',
        to: '2026-12-01T00:00:00.000Z',
        limit: 50,
      })
    ).rejects.toBeInstanceOf(BadRequestException);

    // Filter match by agent + workflow + status
    const filtered = await service.listExecutions(ORG_A, {
      agentId: AGENT_1,
      workflowVersionId: WF_VERSION_1,
      status: 'failed',
      limit: 50,
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.id).toBe(created.id);

    // Store enforces step immutability (no updateStep/deleteStep exists)
    expect('updateStep' in store).toBe(false);
    expect('deleteStep' in store).toBe(false);
  });

  it('exports formula-safe CSV and JSON, soft-deletes executions with compliance retention, and prunes by org retentionDays (default 90d)', async () => {
    const store = new InMemoryExecutionsStore();
    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'audit-2' });

    const workflowsService = {
      assertWorkflowVersionExists: vi.fn().mockResolvedValue({
        id: WF_VERSION_1,
        workflowId: '66666666-6666-4666-8666-666666666666',
      }),
    } as unknown as WorkflowsService;

    const orgStore = {
      findOrganizationByIdScoped: vi.fn().mockResolvedValue({
        id: ORG_A,
        settings: { retentionDays: 30 },
      }),
    } as unknown as OrganizationsStore;

    const service = new ExecutionsService(
      store,
      workflowsService,
      { recordSecurityEvent } as unknown as AuditService,
      orgStore
    );
    const replayService = new ReplayService(store, {
      recordSecurityEvent,
    } as unknown as AuditService);
    const controller = new ExecutionsController(
      service,
      workflowsService,
      {} as unknown as TemporalService,
      replayService
    );

    const created = await service.createExecution({
      user: ADMIN_USER,
      dto: { workflowVersionId: WF_VERSION_1, input: {} },
    });

    await service.appendStep(ORG_A, created.id, {
      stepName: '=SUM(1,2)',
      agentId: AGENT_1,
      input: { formulaCheck: 'ok' },
      output: { ok: true },
      status: 'completed',
      durationMs: 12,
      retryCount: 0,
    });

    const headers: Record<string, string> = {};
    const csvBody = await controller.exportExecutionHistory(ADMIN_USER, created.id, 'csv', {
      setHeader: (name: string, value: string): void => {
        headers[name] = value;
      },
    });
    expect(headers['Content-Type']).toBe('text/csv; charset=utf-8');
    expect(headers['Content-Disposition']).toContain(`execution-${created.id}-history.csv`);
    expect(csvBody).toContain('"\'=SUM(1,2)"');

    const details = await service.getExecutionDetails(ORG_A, created.id);
    expect(serializeExecutionHistoryToCsv({ ...details, steps: [] }).split('\n')).toHaveLength(2);

    // Soft delete hides execution from default listing while retaining immutable steps for compliance
    const deleted = await controller.softDeleteExecution(ADMIN_USER, created.id, {
      ip: '127.0.0.1',
    });
    expect(deleted.deletedAt).not.toBeNull();
    expect(await service.listExecutions(ORG_A, { limit: 50 })).toHaveLength(0);
    expect(await service.listExecutions(ORG_A, { includeDeleted: true, limit: 50 })).toHaveLength(
      1
    );
    expect((await service.getExecutionDetails(ORG_A, created.id, true)).steps).toHaveLength(1);

    // Backdate another execution 45 days ago -> dryRun finds 1, prune with retentionDays=30 soft-deletes it
    const stale = await service.createExecution({
      user: ADMIN_USER,
      dto: { workflowVersionId: WF_VERSION_1, input: {} },
    });
    const currentStale = store.executions.get(stale.id);
    if (currentStale !== undefined) {
      store.executions.set(stale.id, {
        ...currentStale,
        startedAt: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000),
      });
    }

    const dry = await controller.pruneRetention(ADMIN_USER, { dryRun: true }, { ip: '127.0.0.1' });
    expect(dry.retentionDays).toBe(30);
    expect(dry.prunedCount).toBe(1);

    const pruned = await controller.pruneRetention(
      ADMIN_USER,
      { dryRun: false },
      { ip: '127.0.0.1' }
    );
    expect(pruned.prunedCount).toBe(1);
    expect(await service.listExecutions(ORG_A, { limit: 50 })).toHaveLength(0);
  });
});

describe('Phase 33 Workflow Replay & Time-Travel Debugging unit tests', () => {
  it('deterministically inspects a failed 9-step workflow, creates checkpoint execution from step 8 with fresh idempotency keys, and leaves source unmodified', async () => {
    const store = new InMemoryExecutionsStore();
    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'audit-replay' });
    const auditMock = { recordSecurityEvent } as unknown as AuditService;

    const workflowsService = {
      assertWorkflowVersionExists: vi.fn().mockResolvedValue({
        id: WF_VERSION_1,
        workflowId: '66666666-6666-4666-8666-666666666666',
      }),
    } as unknown as WorkflowsService;

    const service = new ExecutionsService(store, workflowsService, auditMock);
    const replayService = new ReplayService(store, auditMock);
    const controller = new ExecutionsController(
      service,
      workflowsService,
      {} as unknown as TemporalService,
      replayService
    );

    const source = await service.createExecution({
      user: ADMIN_USER,
      dto: {
        workflowVersionId: WF_VERSION_1,
        input: { incidentId: 'inc-step9', env: 'staging' },
        agentId: AGENT_1,
      },
    });

    let step9Id = '';
    for (let i = 1; i <= 9; i += 1) {
      const isStep9 = i === 9;
      const recorded = await service.appendStep(ORG_A, source.id, {
        stepName: `step-${i}`,
        agentId: AGENT_1,
        toolId: isStep9 ? 'rollback-deployment' : 'read-logs',
        input: { stepNum: i },
        output: isStep9 ? { rolledBack: false } : { [`s${i}`]: `done-${i}`, checkpointVal: i * 10 },
        status: isStep9 ? 'failed' : 'completed',
        durationMs: 25 * i,
        retryCount: isStep9 ? 2 : 0,
        ...(isStep9 ? { error: 'Healthcheck timeout on step 9' } : {}),
      });
      if (isStep9) {
        step9Id = recorded.id;
      }
    }
    await service.updateExecutionStatus(ORG_A, source.id, { status: 'failed' });

    // Reconstruct timeline read-only (does not invoke tools or modify source execution)
    const timeline = await controller.getExecutionReplay(ADMIN_USER, source.id);
    expect(timeline.deterministic).toBe(true);
    expect(timeline.modifiesProductionData).toBe(false);
    expect(timeline.totalSteps).toBe(9);
    expect(timeline.failedStepIndex).toBe(9);

    // Inspect step 9 specifically (stateBefore has step 8 output; stateAfter preserves error)
    const inspected9 = await controller.inspectReplayStep(ADMIN_USER, source.id, step9Id);
    expect(inspected9.stepIndex).toBe(9);
    expect(inspected9.error).toBe('Healthcheck timeout on step 9');
    expect(inspected9.stateBefore['checkpointVal']).toBe(80);
    expect(inspected9.stateAfter['lastError']).toBe('Healthcheck timeout on step 9');

    // Create new execution from checkpoint (defaults to step 8 before failure)
    const checkpoint = await controller.replayFromCheckpoint(
      ADMIN_USER,
      source.id,
      { fromStepIndex: 8, reason: 'Recover from step 9 outage' },
      { ip: '127.0.0.1' }
    );
    expect(checkpoint.sourceExecutionId).toBe(source.id);
    expect(checkpoint.newExecutionId).not.toBe(source.id);
    expect(checkpoint.checkpointStepIndex).toBe(8);
    expect(checkpoint.modifiesSourceData).toBe(false);
    expect(checkpoint.generatedIdempotencyKeys).toHaveLength(1);
    expect(checkpoint.generatedIdempotencyKeys[0]?.stepIndex).toBe(9);
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'EXECUTION_CHECKPOINT_REPLAYED',
        outcome: 'allowed',
      })
    );

    // Source execution & 9 steps remain completely unmodified
    const sourceAfter = await service.getExecutionDetails(ORG_A, source.id);
    expect(sourceAfter.status).toBe('failed');
    expect(sourceAfter.steps).toHaveLength(9);
  });

  it('rejects out-of-range checkpoint requests and missing steps cleanly', async () => {
    const store = new InMemoryExecutionsStore();
    const auditMock = {
      recordSecurityEvent: vi.fn().mockResolvedValue({ id: 'audit-err' }),
    } as unknown as AuditService;
    const workflowsService = {
      assertWorkflowVersionExists: vi.fn().mockResolvedValue({
        id: WF_VERSION_1,
        workflowId: '66666666-6666-4666-8666-666666666666',
      }),
    } as unknown as WorkflowsService;
    const service = new ExecutionsService(store, workflowsService, auditMock);
    const replayService = new ReplayService(store, auditMock);

    const exec = await service.createExecution({
      user: ADMIN_USER,
      dto: { workflowVersionId: WF_VERSION_1, input: {} },
    });

    await expect(replayService.inspectStep(ORG_A, exec.id, { stepIndex: 1 })).rejects.toThrow();
    await expect(
      replayService.createExecutionFromCheckpoint({
        user: ADMIN_USER,
        sourceExecutionId: exec.id,
        dto: {},
      })
    ).rejects.toThrow();
  });
});

describe('Phase 34 Checkpoint Resume Mechanism unit tests', () => {
  it('resumes from last completed step, regenerates expired idempotency keys, logs audit event, and enforces max 10 resumes', async () => {
    const store = new InMemoryExecutionsStore();
    const idemStore = new InMemoryIdempotencyStore();
    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'audit-resume' });
    const auditMock = { recordSecurityEvent } as unknown as AuditService;

    const workflowsService = {
      assertWorkflowVersionExists: vi.fn().mockResolvedValue({
        id: WF_VERSION_1,
        workflowId: '66666666-6666-4666-8666-666666666666',
      }),
    } as unknown as WorkflowsService;

    const executionsService = new ExecutionsService(store, workflowsService, auditMock);
    const replayService = new ReplayService(store, auditMock);
    const resumeService = new CheckpointResumeService(store, auditMock, idemStore);
    const controller = new ExecutionsController(
      executionsService,
      workflowsService,
      {} as unknown as TemporalService,
      replayService,
      resumeService
    );

    const exec = await executionsService.createExecution({
      user: ADMIN_USER,
      dto: { workflowVersionId: WF_VERSION_1, input: { inc: 'inc-resume-1' }, agentId: AGENT_1 },
    });

    await executionsService.appendStep(ORG_A, exec.id, {
      stepName: 'triage',
      agentId: AGENT_1,
      input: {},
      output: { severity: 'high' },
      status: 'completed',
      durationMs: 40,
      retryCount: 0,
    });
    await executionsService.appendStep(ORG_A, exec.id, {
      stepName: 'investigate',
      agentId: AGENT_1,
      input: {},
      output: { rootCause: 'oom' },
      status: 'completed',
      durationMs: 85,
      retryCount: 0,
    });

    const resumed = await controller.resumeExecution(
      ADMIN_USER,
      exec.id,
      {
        reason: 'worker_crash',
        workerId: 'worker-b',
        expectedSteps: ['triage', 'investigate', 'planRemediation', 'executeRemediation'],
      },
      { ip: '127.0.0.1' }
    );

    expect(resumed.status).toBe('running');
    expect(resumed.completedStepCount).toBe(2);
    expect(resumed.pendingStepsRemaining).toEqual(['planRemediation', 'executeRemediation']);
    expect(resumed.resumeMetadata.resumedFrom).toBe('investigate');
    expect(resumed.resumeMetadata.resumeCount).toBe(1);
    expect(resumed.resumeMetadata.regeneratedIdempotencyKeys.every((k) => k.regenerated)).toBe(
      true
    );
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'EXECUTION_RESUMED',
        outcome: 'allowed',
      })
    );

    // Exhaust up to max 10 resumes; 11th must fail with ConflictException & audit
    for (let attempt = 2; attempt <= MAX_EXECUTION_RESUMES; attempt += 1) {
      const next = await controller.resumeExecution(
        ADMIN_USER,
        exec.id,
        { reason: `retry-${attempt}`, expectedSteps: ['planRemediation'] },
        { ip: '127.0.0.1' }
      );
      expect(next.resumeMetadata.resumeCount).toBe(attempt);
    }

    await expect(
      controller.resumeExecution(
        ADMIN_USER,
        exec.id,
        { reason: 'exceed-limit' },
        { ip: '127.0.0.1' }
      )
    ).rejects.toThrow('exceeded maximum resume attempts (10)');
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'EXECUTION_RESUME_LIMIT_EXCEEDED',
        outcome: 'denied',
      })
    );
  });
});

describe('Phase 38 Execution Explorer API unit tests', () => {
  it('supports full-text search across inputs/outputs, org stats, OTel trace JSON, cost breakdown, pagination default 20 & 100 req/min/org rate limit', async () => {
    const store = new InMemoryExecutionsStore();
    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'audit-exp' });
    const recordPermissionDenied = vi.fn().mockResolvedValue({ id: 'audit-deny-exp' });
    const workflowsService = {
      assertWorkflowVersionExists: vi.fn().mockResolvedValue({
        id: WF_VERSION_1,
        workflowId: '66666666-6666-4666-8666-666666666666',
        versionNumber: 1,
        organizationId: ORG_A,
      }),
    } as unknown as WorkflowsService;
    const auditService = {
      recordSecurityEvent,
      recordPermissionDenied,
    } as unknown as AuditService;

    const service = new ExecutionsService(store, workflowsService, auditService);
    const replayService = new ReplayService(store, workflowsService, auditService);
    const checkpointResumeService = new CheckpointResumeService(
      store,
      auditService,
      new InMemoryIdempotencyStore()
    );
    const controller = new ExecutionsController(
      service,
      workflowsService,
      {} as unknown as TemporalService,
      replayService,
      checkpointResumeService
    );

    const created = await controller.createExecution(ADMIN_USER, undefined, {
      workflowVersionId: WF_VERSION_1,
      agentId: AGENT_1,
      input: { incidentTitle: 'Redis connection refused on checkout-api' },
    });

    await controller.appendExecutionStep(ADMIN_USER, undefined, created.id, {
      stepName: 'llm.call',
      agentId: AGENT_1,
      input: { prompt: 'Diagnose checkout-api Redis timeout' },
      output: { diagnosis: 'Maxclients saturation detected' },
      status: 'completed',
      durationMs: 420,
      retryCount: 0,
      costUsd: 0.015,
      tokens: 600,
    });

    await controller.appendExecutionStep(ADMIN_USER, undefined, created.id, {
      stepName: 'tool.call',
      agentId: AGENT_1,
      toolId: 'read-logs',
      input: { service: 'checkout-api' },
      output: { lines: 120 },
      status: 'completed',
      durationMs: 180,
      retryCount: 0,
      costUsd: 0.005,
      tokens: 100,
    });

    await controller.updateExecutionStatus(ADMIN_USER, undefined, created.id, {
      status: 'completed',
    });

    const searchResult = await controller.searchExecutions(ADMIN_USER, {
      q: 'Maxclients',
      page: 1,
      limit: 20,
    });
    expect(searchResult.total).toBe(1);
    expect(searchResult.limit).toBe(20);
    expect(searchResult.items[0]?.id).toBe(created.id);
    expect(searchResult.items[0]?.matchedSnippet).toContain('Maxclients');

    const stats = await controller.getExecutionStats(ADMIN_USER, {});
    expect(stats.totalExecutions).toBe(1);
    expect(stats.completedCount).toBe(1);
    expect(stats.successRate).toBe(1);
    expect(stats.totalCostUsd).toBe(0.02);

    // Exercise persisted-step fallback, as after an API process restart.
    getGlobalTraceStore().clear();
    const traceJson = await controller.getExecutionTrace(ADMIN_USER, created.id);
    expect(traceJson.format).toBe('nexus-otel-trace-v1');
    expect(traceJson.report.executionId).toBe(created.id);
    expect(traceJson.report.breakdown.llmMs).toBeGreaterThanOrEqual(420);

    const cost = await controller.getExecutionCost(ADMIN_USER, created.id);
    expect(cost.currency).toBe('USD');
    expect(cost.total).toBe(0.02);
    expect(cost.llmCost + cost.toolCost + cost.infrastructureCost).toBeCloseTo(0.02, 4);

    const guard = new OrgRateLimitGuard();
    const headers: Record<string, string> = {};
    const makeCtx = (orgId: string): never =>
      ({
        switchToHttp: () => ({
          getRequest: (): { user: { organizationId: string } } => ({
            user: { organizationId: orgId },
          }),
          getResponse: (): { setHeader: (k: string, v: string) => void } => ({
            setHeader: (k: string, v: string): void => {
              headers[k] = v;
            },
          }),
        }),
      }) as never;

    for (let i = 0; i < EXECUTION_EXPLORER_RATE_LIMIT; i += 1) {
      expect(guard.canActivate(makeCtx(ORG_A))).toBe(true);
    }
    expect(headers['X-RateLimit-Remaining']).toBe('0');
    expect(() => guard.canActivate(makeCtx(ORG_A))).toThrow(
      'Organization rate limit exceeded (100 requests per minute per org)'
    );
    // Isolated per org
    expect(guard.canActivate(makeCtx(ORG_B))).toBe(true);
  });
});
