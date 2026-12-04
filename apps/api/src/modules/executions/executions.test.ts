import 'reflect-metadata';
import crypto from 'node:crypto';

import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { AuthenticatedUser } from '@nexus/shared';

import type { AuditService } from '../audit/audit.service';
import type { OrganizationsStore } from '../organizations/organizations.store';
import type { TemporalService } from '../temporal/temporal.service';
import type { WorkflowsService } from '../workflows/workflows.service';

import { ExecutionsController } from './executions.controller';
import { ExecutionsService, serializeExecutionHistoryToCsv } from './executions.service';
import {
  type AppendImmutableStepInput,
  type CreateExecutionRecordInput,
  type ExecutionHistoryRecord,
  type ExecutionStepHistoryRecord,
  ExecutionsStore,
  type ListExecutionsFilter,
  type UpdateExecutionStatusInput,
} from './executions.store';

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
    const controller = new ExecutionsController(
      service,
      workflowsService,
      {} as unknown as TemporalService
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
