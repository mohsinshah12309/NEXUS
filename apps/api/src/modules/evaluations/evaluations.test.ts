import 'reflect-metadata';
import crypto from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { AuthenticatedUser } from '@nexus/shared';

import { EvaluationsController } from './evaluations.controller';
import { EvaluationsService } from './evaluations.service';
import {
  EvaluationsStore,
  type InsertEvaluationRunInput,
  type PersistedEvaluationCase,
  type PersistedEvaluationRun,
  type UpsertEvaluationCaseInput,
} from './evaluations.store';

class InMemoryEvaluationsStore extends EvaluationsStore {
  private readonly cases = new Map<string, PersistedEvaluationCase>();
  private readonly runs: PersistedEvaluationRun[] = [];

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
    expect(run1.passRate).toBe(1);
    expect(run1.regressionDelta).toBeNull();

    // Simulate second run where first case returns wrong tool -> passRate drops slightly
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
    expect(run2.regressionDelta).toBeLessThan(0);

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
