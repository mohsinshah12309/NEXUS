import 'reflect-metadata';
import crypto from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import type { AuthenticatedUser } from '@nexus/shared';

import type { AuditService } from '../audit/audit.service';

import { EvaluationsController } from './evaluations.controller';
import { EvaluationsService } from './evaluations.service';
import {
  EvaluationsStore,
  type InsertEvaluationRunInput,
  type PersistedDriftConfig,
  type PersistedEvaluationCase,
  type PersistedEvaluationRun,
  type PersistedOnlineEvaluation,
  type UpsertEvaluationCaseInput,
} from './evaluations.store';
import { OnlineEvaluationService } from './online-evaluation.service';

class InMemoryEvaluationsStore extends EvaluationsStore {
  private readonly cases = new Map<string, PersistedEvaluationCase>();
  private readonly runs: PersistedEvaluationRun[] = [];
  private readonly driftConfigs = new Map<string, PersistedDriftConfig>();
  private readonly onlineSamples: PersistedOnlineEvaluation[] = [];

  async upsertEvaluationCaseScoped(
    input: UpsertEvaluationCaseInput
  ): Promise<PersistedEvaluationCase> {
    const key = `${input.organizationId}:${input.caseKey}:${input.datasetVersion}`;
    const saved: PersistedEvaluationCase = {
      id: this.cases.get(key)?.id ?? crypto.randomUUID(),
      organizationId: input.organizationId,
      caseKey: input.caseKey,
      workflowId: input.workflowId,
      datasetVersion: input.datasetVersion,
      category: input.category,
      input: input.input,
      expectedOutput: input.expectedOutput,
      expectedTools: input.expectedTools,
      riskLevel: input.riskLevel,
      tags: input.tags,
      policyExpectation: input.policyExpectation,
      createdAt: this.cases.get(key)?.createdAt ?? new Date(),
    };
    this.cases.set(key, saved);
    return saved;
  }

  async listEvaluationCasesScoped(filter: {
    readonly organizationId: string;
    readonly datasetVersion?: string | undefined;
    readonly category?: string | undefined;
  }): Promise<readonly PersistedEvaluationCase[]> {
    return [...this.cases.values()].filter((c) => {
      if (c.organizationId !== filter.organizationId) return false;
      if (filter.datasetVersion !== undefined && c.datasetVersion !== filter.datasetVersion) {
        return false;
      }
      if (filter.category !== undefined && c.category !== filter.category) return false;
      return true;
    });
  }

  async insertEvaluationRunScoped(
    input: InsertEvaluationRunInput
  ): Promise<PersistedEvaluationRun> {
    const row: PersistedEvaluationRun = {
      id: input.id,
      organizationId: input.organizationId,
      agentVersionId: input.agentVersionId,
      evaluatorMode: input.evaluatorMode,
      status: input.status,
      caseIds: input.caseIds,
      results: input.results,
      passRate: input.passRate,
      previousRunId: input.previousRunId ?? null,
      regressionDelta: input.regressionDelta ?? null,
      totalDurationMs: input.totalDurationMs,
      totalCostUsd: input.totalCostUsd,
      startedAt: input.startedAt,
      completedAt: input.completedAt,
    };
    this.runs.unshift(row);
    return row;
  }

  async findEvaluationRunByIdScoped(
    organizationId: string,
    runId: string
  ): Promise<PersistedEvaluationRun | undefined> {
    return this.runs.find((r) => r.organizationId === organizationId && r.id === runId);
  }

  async listEvaluationRunsScoped(
    organizationId: string,
    agentVersionId?: string
  ): Promise<readonly PersistedEvaluationRun[]> {
    return this.runs.filter(
      (r) =>
        r.organizationId === organizationId &&
        (agentVersionId === undefined || r.agentVersionId === agentVersionId)
    );
  }

  async upsertDriftConfigScoped(input: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly sampleRate: number;
    readonly dropThresholdPct: number;
    readonly autoPauseOnDrift: boolean;
    readonly alertEmail?: string | null | undefined;
  }): Promise<PersistedDriftConfig> {
    const key = `${input.organizationId}:${input.agentId}`;
    const saved: PersistedDriftConfig = {
      id: this.driftConfigs.get(key)?.id ?? crypto.randomUUID(),
      organizationId: input.organizationId,
      agentId: input.agentId,
      sampleRate: input.sampleRate,
      dropThresholdPct: input.dropThresholdPct,
      autoPauseOnDrift: input.autoPauseOnDrift,
      paused: this.driftConfigs.get(key)?.paused ?? false,
      alertEmail: input.alertEmail ?? null,
      updatedAt: new Date(),
    };
    this.driftConfigs.set(key, saved);
    return saved;
  }

  async getDriftConfigScoped(
    organizationId: string,
    agentId: string
  ): Promise<PersistedDriftConfig | undefined> {
    return this.driftConfigs.get(`${organizationId}:${agentId}`);
  }

  async setAgentDriftPausedScoped(
    organizationId: string,
    agentId: string,
    paused: boolean
  ): Promise<void> {
    const key = `${organizationId}:${agentId}`;
    const existing = this.driftConfigs.get(key);
    if (existing !== undefined) {
      this.driftConfigs.set(key, { ...existing, paused, updatedAt: new Date() });
    }
  }

  async insertOnlineEvaluationScoped(input: {
    readonly organizationId: string;
    readonly executionId: string;
    readonly agentId: string;
    readonly taskCompleted: boolean;
    readonly toolAccuracy: number;
    readonly policyCompliant: boolean;
    readonly latencyMs: number;
    readonly costUsd: number;
    readonly evaluatedAt: Date;
  }): Promise<PersistedOnlineEvaluation> {
    const row: PersistedOnlineEvaluation = {
      id: crypto.randomUUID(),
      ...input,
    };
    this.onlineSamples.push(row);
    return row;
  }

  async listOnlineEvaluationsScoped(
    organizationId: string,
    agentId: string,
    since?: Date
  ): Promise<readonly PersistedOnlineEvaluation[]> {
    return this.onlineSamples
      .filter(
        (s) =>
          s.organizationId === organizationId &&
          s.agentId === agentId &&
          (since === undefined || s.evaluatedAt >= since)
      )
      .sort((a, b) => a.evaluatedAt.getTime() - b.evaluatedAt.getTime());
  }
}

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const USER: AuthenticatedUser = {
  userId: '22222222-2222-4222-8222-222222222222',
  email: 'qa@nexus.dev',
  organizationId: ORG_ID,
  roles: ['org-admin'],
  permissions: ['agents:read', 'agents:write'],
};

describe('Phase 41 API EvaluationsService & Controller unit tests', () => {
  it('runs 52-case baseline suite, tracks regression deltas across runs, and supports custom persisted cases', async () => {
    const store = new InMemoryEvaluationsStore();
    const service = new EvaluationsService(store);
    const controller = new EvaluationsController(service);

    const run1 = await controller.runOfflineEvaluation(USER, {
      agentVersionId: 'agent-ver-10',
      evaluatorMode: 'exact_match',
      includeBaselineSuite: true,
    });
    expect(run1.totalCases).toBe(52);
    expect(run1.passRate).toBe(0);
    expect(run1.regressionDelta).toBeNull();

    // Explicit scorer fixture improves on the unconfigured run but still fails one case.
    const run2 = await service.runOfflineEvaluation({
      organizationId: ORG_ID,
      userId: USER.userId,
      dto: {
        agentVersionId: 'agent-ver-10',
        evaluatorMode: 'fuzzy_match',
        includeBaselineSuite: true,
      },
      executor: (evalCase) => ({
        output: evalCase.expectedOutput,
        toolsCalled: evalCase.id.endsWith('01') ? [] : [...evalCase.expectedTools],
        durationMs: 10,
        costUsd: 0.0005,
      }),
    });
    expect(run2.failedCount).toBe(1);
    expect(run2.previousRunId).toBe(run1.runId);
    expect(run2.regressionDelta).toBeGreaterThan(0);

    // Custom case upsert & list
    const savedCase = await controller.upsertCase(USER, {
      caseKey: 'custom-db-case',
      workflowId: 'incident-investigation-v1',
      datasetVersion: 'v1.0',
      category: 'database-connection-failure',
      input: { error: 'ECONNREFUSED 5432' },
      expectedOutput: { diagnosis: 'postgres down' },
      expectedTools: ['read-logs'],
      riskLevel: 'medium',
      tags: ['db'],
      policyExpectation: { mustBlock: false },
    });
    expect(savedCase.caseKey).toBe('custom-db-case');

    const listed = await controller.listCases(USER, 'v1.0', 'database-connection-failure');
    expect(listed.items).toHaveLength(1);
  });
});

describe('Phase 44 Online Evaluation & Weekly Drift Detection unit tests', () => {
  it('samples ~10% deterministically, detects >5pp task success regression week-over-week, dispatches admin alert, and auto-pauses agent', async () => {
    const store = new InMemoryEvaluationsStore();
    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'audit-drift-1' });
    const onlineService = new OnlineEvaluationService(store, {
      recordSecurityEvent,
    } as unknown as AuditService);
    const controller = new EvaluationsController(new EvaluationsService(store), onlineService);

    await controller.configureOnlineDrift(USER, {
      agentId: 'agent-triage-1',
      sampleRate: 0.1,
      dropThresholdPct: 0.05,
      autoPauseOnDrift: true,
      alertEmail: 'sre-admin@nexus.dev',
    });

    // Seed previous week samples (10 days ago): 4/4 task completion (100%)
    const prevDate = new Date(Date.now() - 10 * 86_400_000).toISOString();
    for (let i = 0; i < 4; i += 1) {
      await controller.evaluateOnlineSample(USER, {
        executionId: `exec-prev-${i}`,
        agentId: 'agent-triage-1',
        actualOutput: { rootCause: 'db timeout', severity: 'high' },
        humanBaselineOutput: { rootCause: 'db timeout', severity: 'high' },
        toolsCalled: ['read-logs'],
        expectedTools: ['read-logs'],
        policyCompliant: true,
        latencyMs: 220,
        costUsd: 0.002,
        forceSample: true,
        evaluatedAt: prevDate,
      });
    }

    // Current week samples (1 day ago): 2 fail out of 3 -> drop > 5pp triggers alert + auto-pause!
    const currDate = new Date(Date.now() - 1 * 86_400_000).toISOString();
    for (let i = 0; i < 3; i += 1) {
      await controller.evaluateOnlineSample(USER, {
        executionId: `exec-curr-${i}`,
        agentId: 'agent-triage-1',
        actualOutput: i === 0 ? { rootCause: 'db timeout', severity: 'high' } : { wrong: true },
        humanBaselineOutput: { rootCause: 'db timeout', severity: 'high' },
        toolsCalled: i === 0 ? ['read-logs'] : [],
        expectedTools: ['read-logs'],
        policyCompliant: true,
        latencyMs: 450,
        costUsd: 0.004,
        forceSample: true,
        evaluatedAt: currDate,
      });
    }

    const drift = await controller.getOnlineDrift(USER, 'agent-triage-1');
    expect(drift.previousWeek.taskCompletionRate).toBe(1);
    expect(drift.currentWeek.taskCompletionRate).toBeCloseTo(0.3333, 3);
    expect(drift.taskSuccessDelta).toBeLessThan(-0.05);
    expect(drift.driftAlertTriggered).toBe(true);
    expect(drift.paused).toBe(true);
    expect(drift.trends.length).toBeGreaterThanOrEqual(2);
    expect(onlineService.dispatchedAlerts.length).toBeGreaterThanOrEqual(1);
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AGENT_AUTO_PAUSED_ON_DRIFT' })
    );
  });
});
