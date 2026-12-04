import 'reflect-metadata';
import crypto from 'node:crypto';

import { ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { AuthenticatedUser } from '@nexus/shared';

import type { AuditService } from '../audit/audit.service';
import type { WorkflowsService } from '../workflows/workflows.service';

import { DlqController } from './dlq.controller';
import { DlqService, StubDlqAlertNotifier, serializeDlqToCsv } from './dlq.service';
import {
  type DlqRecord,
  DlqStore,
  type EnqueueDlqInput,
  type ListDlqFilter,
  type UpdateDlqResolutionInput,
} from './dlq.store';

const ORG_1 = '11111111-1111-4111-8111-111111111111';
const USER_1: AuthenticatedUser = {
  userId: '22222222-2222-4222-8222-222222222222',
  email: 'admin@nexus.dev',
  organizationId: ORG_1,
  roles: ['org-admin'],
  permissions: ['executions:read', 'executions:write'],
};

class InMemoryDlqStore extends DlqStore {
  readonly records = new Map<string, DlqRecord>();

  async enqueueScoped(input: EnqueueDlqInput): Promise<DlqRecord> {
    const existing = [...this.records.values()].find(
      (item) =>
        item.organizationId === input.organizationId && item.executionId === input.executionId
    );
    const now = new Date();
    const record: DlqRecord = {
      id: existing?.id ?? crypto.randomUUID(),
      organizationId: input.organizationId,
      executionId: input.executionId,
      agentId: input.agentId ?? null,
      toolId: input.toolId ?? null,
      errorType: input.errorType,
      failureReason: input.failureReason,
      failedAt: now,
      retryCount: input.retryCount,
      maxRetries: input.maxRetries,
      resolutionStatus: 'pending',
      escalatedTo: null,
      resolvedBy: null,
      resolvedAt: null,
      resolutionNotes: null,
      metadata: input.metadata ?? {},
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.records.set(record.id, record);
    return record;
  }

  async findByIdScoped(organizationId: string, id: string): Promise<DlqRecord | undefined> {
    const row = this.records.get(id);
    if (row === undefined || row.organizationId !== organizationId) {
      return undefined;
    }
    return row;
  }

  async listScoped(filter: ListDlqFilter): Promise<readonly DlqRecord[]> {
    return [...this.records.values()]
      .filter((row) => {
        if (row.organizationId !== filter.organizationId) {
          return false;
        }
        if (
          filter.resolutionStatus !== undefined &&
          row.resolutionStatus !== filter.resolutionStatus
        ) {
          return false;
        }
        if (filter.agentId !== undefined && row.agentId !== filter.agentId) {
          return false;
        }
        if (filter.toolId !== undefined && row.toolId !== filter.toolId) {
          return false;
        }
        if (filter.errorType !== undefined && row.errorType !== filter.errorType) {
          return false;
        }
        return true;
      })
      .slice(0, filter.limit ?? 50);
  }

  async updateResolutionScoped(input: UpdateDlqResolutionInput): Promise<DlqRecord | undefined> {
    const existing = await this.findByIdScoped(input.organizationId, input.id);
    if (existing === undefined) {
      return undefined;
    }
    const updated: DlqRecord = {
      ...existing,
      resolutionStatus: input.resolutionStatus,
      retryCount: input.retryCount ?? existing.retryCount,
      escalatedTo: input.escalatedTo !== undefined ? input.escalatedTo : existing.escalatedTo,
      resolvedBy: input.resolvedBy !== undefined ? input.resolvedBy : existing.resolvedBy,
      resolvedAt: input.resolvedAt !== undefined ? input.resolvedAt : existing.resolvedAt,
      resolutionNotes:
        input.resolutionNotes !== undefined ? input.resolutionNotes : existing.resolutionNotes,
      updatedAt: new Date(),
    };
    this.records.set(updated.id, updated);
    return updated;
  }
}

describe('Phase 35 Dead Letter Queue unit tests', () => {
  it('routes failed executions into DLQ, fires org-admin alert past threshold, computes breakdowns, handles retry/escalate/abort, and exports safe CSV', async () => {
    const store = new InMemoryDlqStore();
    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'audit-dlq' });
    const notifier = new StubDlqAlertNotifier();
    const service = new DlqService(
      store,
      { recordSecurityEvent } as unknown as AuditService,
      notifier,
      2 // alert threshold = 2 -> 3rd pending triggers org admin alert
    );
    const controller = new DlqController(service);

    const exec1 = crypto.randomUUID();
    const exec2 = crypto.randomUUID();
    const exec3 = crypto.randomUUID();

    const first = await controller.enqueue(
      USER_1,
      {
        executionId: exec1,
        agentId: 'agent-alpha',
        toolId: 'rollback-deployment',
        errorType: 'timeout',
        failureReason: '=CMD|timeout at deploy',
        retryCount: 5,
        maxRetries: 5,
        metadata: {},
      },
      { ip: '127.0.0.1' }
    );
    const second = await controller.enqueue(
      USER_1,
      {
        executionId: exec2,
        agentId: 'agent-alpha',
        toolId: 'restart-service',
        errorType: 'timeout',
        failureReason: 'Pod restart hung',
        retryCount: 5,
        maxRetries: 5,
        metadata: {},
      },
      { ip: '127.0.0.1' }
    );
    expect(notifier.sentAlerts).toHaveLength(0);

    // 3rd pending exceeds threshold=2 -> alerts org admin + writes DLQ_THRESHOLD_ALERT audit event
    await controller.enqueue(
      USER_1,
      {
        executionId: exec3,
        agentId: 'agent-beta',
        toolId: 'rollback-deployment',
        errorType: 'max_retries_exhausted',
        failureReason: 'Exhausted all 5 attempts',
        retryCount: 5,
        maxRetries: 5,
        metadata: {},
      },
      { ip: '127.0.0.1' }
    );
    expect(notifier.sentAlerts).toHaveLength(1);
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'DLQ_THRESHOLD_ALERT', outcome: 'allowed' })
    );

    const metrics = await controller.metrics(USER_1);
    expect(metrics.totalEntries).toBe(3);
    expect(metrics.pendingCount).toBe(3);
    expect(metrics.alertTriggered).toBe(true);
    expect(metrics.byAgent[0]?.key).toBe('agent-alpha');
    expect(metrics.byErrorType[0]?.key).toBe('timeout');

    // Retry, Escalate, Abort actions + prevent retrying an aborted entry
    const retried = await controller.retry(
      USER_1,
      first.id,
      { notes: 'Re-queued after upstream fix' },
      { ip: '127.0.0.1' }
    );
    expect(retried.resolutionStatus).toBe('retried');
    expect(retried.retryCount).toBe(6);

    const escalated = await controller.escalate(
      USER_1,
      second.id,
      { escalatedTo: 'org-admin', notes: 'Needs platform lead review' },
      { ip: '127.0.0.1' }
    );
    expect(escalated.resolutionStatus).toBe('escalated');
    expect(escalated.escalatedTo).toBe('org-admin');

    const aborted = await controller.abort(
      USER_1,
      second.id,
      { notes: 'Duplicate incident aborted' },
      { ip: '127.0.0.1' }
    );
    expect(aborted.resolutionStatus).toBe('aborted');

    await expect(
      controller.retry(USER_1, second.id, {}, { ip: '127.0.0.1' })
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      controller.retry(USER_1, crypto.randomUUID(), {}, { ip: '127.0.0.1' })
    ).rejects.toBeInstanceOf(NotFoundException);

    // Formula-safe CSV export check
    const headers: Record<string, string> = {};
    const csv = await controller.exportCsv(
      USER_1,
      { limit: 50 },
      {
        setHeader: (name: string, value: string): void => {
          headers[name] = value;
        },
      }
    );
    expect(headers['Content-Type']).toBe('text/csv; charset=utf-8');
    expect(csv).toContain('"\'=CMD|timeout at deploy"');
    expect(serializeDlqToCsv([]).split('\n')).toHaveLength(2);
  });

  it('auto-routes failed execution steps with retryCount >= max retries to DLQ from ExecutionsService', async () => {
    const dlqStore = new InMemoryDlqStore();
    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'audit-auto-dlq' });
    const auditMock = { recordSecurityEvent } as unknown as AuditService;
    const dlqService = new DlqService(dlqStore, auditMock, new StubDlqAlertNotifier());

    const { ExecutionsService } = await import('../executions/executions.service');
    const { ExecutionsStore } = await import('../executions/executions.store');

    const execId = crypto.randomUUID();
    const mockExecStore = {
      appendImmutableStepScoped: vi.fn().mockResolvedValue({
        id: crypto.randomUUID(),
        executionId: execId,
        organizationId: ORG_1,
        stepName: 'rollback-deployment',
        agentId: 'agent-exec',
        toolId: 'rollback-deployment',
        input: {},
        output: {},
        status: 'failed',
        durationMs: 250,
        retryCount: 5,
        error: 'Max 5 attempts exhausted',
        createdAt: new Date(),
      }),
    } as unknown as InstanceType<typeof ExecutionsStore>;

    const execService = new ExecutionsService(
      mockExecStore,
      {} as unknown as WorkflowsService,
      auditMock,
      undefined,
      dlqService
    );

    await execService.appendStep(ORG_1, execId, {
      stepName: 'rollback-deployment',
      agentId: 'agent-exec',
      toolId: 'rollback-deployment',
      input: {},
      output: {},
      status: 'failed',
      durationMs: 250,
      retryCount: 5,
      error: 'Max 5 attempts exhausted',
    });

    const items = await dlqService.listEntries(ORG_1, { limit: 20 });
    expect(items).toHaveLength(1);
    expect(items[0]?.executionId).toBe(execId);
    expect(items[0]?.errorType).toBe('max_retries_exhausted');
  });
});
