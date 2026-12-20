import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { type AuthenticatedUser, evaluateCanaryHealth, selectCanaryCohort } from '@nexus/shared';

import type { AgentRecord, AgentsStore } from './agents.store';
import { CanaryService } from './canary.service';
import type { CanaryDeploymentRecord, CanaryStore } from './canary.store';

function makeActor(): AuthenticatedUser {
  return {
    userId: '11111111-1111-4111-8111-111111111111',
    organizationId: '22222222-2222-4222-8222-222222222222',
    email: 'release@nexus.dev',
    roles: ['admin'],
    permissions: ['agents:read', 'agents:write', 'executions:approve'],
  };
}

class InMemoryCanaryStore implements CanaryStore {
  public records: CanaryDeploymentRecord[] = [];

  async createCanaryScoped(input: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly baselineVersionNumber: number;
    readonly canaryVersionNumber: number;
    readonly percentage: number;
    readonly durationMinutes: number;
    readonly successCriteria: CanaryDeploymentRecord['successCriteria'];
    readonly createdBy: string;
  }): Promise<CanaryDeploymentRecord> {
    const rec: CanaryDeploymentRecord = {
      id: `33333333-3333-4333-8333-33333333333${this.records.length + 1}`,
      organizationId: input.organizationId,
      agentId: input.agentId,
      baselineVersionNumber: input.baselineVersionNumber,
      canaryVersionNumber: input.canaryVersionNumber,
      percentage: input.percentage,
      durationMinutes: input.durationMinutes,
      successCriteria: { ...input.successCriteria },
      baselineMetrics: {
        sampleCount: 0,
        errorCount: 0,
        errorRatePct: 0,
        avgLatencyMs: 0,
        avgCostUsd: 0,
      },
      canaryMetrics: {
        sampleCount: 0,
        errorCount: 0,
        errorRatePct: 0,
        avgLatencyMs: 0,
        avgCostUsd: 0,
      },
      status: 'active',
      decisionReason: null,
      startedAt: new Date(Date.now() - 120 * 60000),
      endedAt: null,
      createdBy: input.createdBy,
      updatedAt: new Date(),
    };
    this.records.unshift(rec);
    return rec;
  }

  async findActiveCanaryScoped(
    organizationId: string,
    agentId: string
  ): Promise<CanaryDeploymentRecord | undefined> {
    return this.records.find(
      (r) => r.organizationId === organizationId && r.agentId === agentId && r.status === 'active'
    );
  }

  async listCanaryHistoryScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly CanaryDeploymentRecord[]> {
    return this.records.filter((r) => r.organizationId === organizationId && r.agentId === agentId);
  }

  async updateCanaryMetricsScoped(input: {
    readonly organizationId: string;
    readonly canaryId: string;
    readonly baselineMetrics: CanaryDeploymentRecord['baselineMetrics'];
    readonly canaryMetrics: CanaryDeploymentRecord['canaryMetrics'];
  }): Promise<CanaryDeploymentRecord | undefined> {
    const idx = this.records.findIndex(
      (r) => r.organizationId === input.organizationId && r.id === input.canaryId
    );
    const existing = this.records[idx];
    if (existing === undefined) return undefined;
    const next: CanaryDeploymentRecord = {
      ...existing,
      baselineMetrics: input.baselineMetrics,
      canaryMetrics: input.canaryMetrics,
      updatedAt: new Date(),
    };
    this.records[idx] = next;
    return next;
  }

  async finalizeCanaryScoped(input: {
    readonly organizationId: string;
    readonly canaryId: string;
    readonly status: Exclude<CanaryDeploymentRecord['status'], 'active'>;
    readonly decisionReason: string;
    readonly percentage?: number | undefined;
  }): Promise<CanaryDeploymentRecord | undefined> {
    const idx = this.records.findIndex(
      (r) => r.organizationId === input.organizationId && r.id === input.canaryId
    );
    const existing = this.records[idx];
    if (existing === undefined) return undefined;
    const next: CanaryDeploymentRecord = {
      ...existing,
      status: input.status,
      decisionReason: input.decisionReason,
      percentage: input.percentage ?? existing.percentage,
      endedAt: new Date(),
      updatedAt: new Date(),
    };
    this.records[idx] = next;
    return next;
  }
}

describe('Phase 48: Canary Deployment Support', () => {
  const agentId = '44444444-4444-4444-8444-444444444444';
  const mockAgent: AgentRecord = {
    id: agentId,
    organizationId: '22222222-2222-4222-8222-222222222222',
    name: 'triage-agent',
    description: 'Triage agent',
    status: 'production',
    version: 2,
    prompt: 'Analyze logs',
    modelConfig: { provider: 'groq', model: 'llama3-8b-8192', temperature: 0.1, maxTokens: 512 },
    toolPermissions: ['read_logs'],
    budgetLimit: 10,
    evaluationSummary: { passRate: 0.95, promptInjectionPassed: true },
    createdBy: '11111111-1111-4111-8111-111111111111',
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  };

  const mockAgentsStore = {
    findAgentByIdScoped: async (): Promise<AgentRecord | undefined> => mockAgent,
  } as unknown as AgentsStore;

  it('routes approximately 20% of unique incident keys deterministically to canary', () => {
    let canaryCount = 0;
    for (let i = 0; i < 500; i += 1) {
      const cohort = selectCanaryCohort(`incident-key-${i}`, 20);
      if (cohort === 'canary') canaryCount += 1;
    }
    expect(canaryCount).toBeGreaterThan(60);
    expect(canaryCount).toBeLessThan(145);
    expect(selectCanaryCohort('incident-key-1', 20)).toBe(selectCanaryCohort('incident-key-1', 20));
  });

  it('prevents concurrent active canaries and auto-rolls back when error rate threshold is exceeded', async () => {
    const store = new InMemoryCanaryStore();
    const service = new CanaryService(store, mockAgentsStore);
    const actor = makeActor();

    const started = await service.startCanary(actor, agentId, {
      baselineVersionNumber: 2,
      canaryVersionNumber: 3,
      percentage: 10,
      durationMinutes: 60,
      successCriteria: {
        maxErrorRatePct: 10,
        maxLatencyDeltaMs: 300,
        maxCostDeltaUsd: 0.02,
        minSamples: 5,
      },
    });
    expect(started.status).toBe('active');

    await expect(
      service.startCanary(actor, agentId, {
        canaryVersionNumber: 4,
        percentage: 10,
        durationMinutes: 30,
        successCriteria: {
          maxErrorRatePct: 5,
          maxLatencyDeltaMs: 300,
          maxCostDeltaUsd: 0.05,
          minSamples: 10,
        },
      })
    ).rejects.toThrow(ConflictException);

    const routed = await service.routeTraffic(actor.organizationId, agentId, 'inc-001');
    expect(['baseline', 'canary']).toContain(routed.cohort);

    await service.recordSampleAndEvaluate(actor, agentId, {
      cohort: 'canary',
      isError: false,
      latencyMs: 120,
      costUsd: 0.002,
    });
    await service.recordSampleAndEvaluate(actor, agentId, {
      cohort: 'canary',
      isError: true,
      latencyMs: 140,
      costUsd: 0.002,
    });
    const decision = await service.recordSampleAndEvaluate(actor, agentId, {
      cohort: 'canary',
      isError: true,
      latencyMs: 150,
      costUsd: 0.002,
    });

    expect(decision.action).toBe('auto_rollback');
    expect(decision.errorRateBreached).toBe(true);
    expect(decision.canary.status).toBe('rolled_back');

    const history = await service.listCanaryHistory(actor.organizationId, agentId);
    expect(history).toHaveLength(1);
    expect(history[0]?.status).toBe('rolled_back');
  });

  it('auto-promotes to 100% when duration elapsed and all success criteria pass', async () => {
    const store = new InMemoryCanaryStore();
    const service = new CanaryService(store, mockAgentsStore);
    const actor = makeActor();

    await service.startCanary(actor, agentId, {
      baselineVersionNumber: 2,
      canaryVersionNumber: 3,
      percentage: 10,
      durationMinutes: 60,
      successCriteria: {
        maxErrorRatePct: 5,
        maxLatencyDeltaMs: 300,
        maxCostDeltaUsd: 0.05,
        minSamples: 3,
      },
    });

    await service.recordSampleAndEvaluate(actor, agentId, {
      cohort: 'baseline',
      isError: false,
      latencyMs: 200,
      costUsd: 0.004,
    });
    await service.recordSampleAndEvaluate(actor, agentId, {
      cohort: 'canary',
      isError: false,
      latencyMs: 190,
      costUsd: 0.003,
    });
    await service.recordSampleAndEvaluate(actor, agentId, {
      cohort: 'canary',
      isError: false,
      latencyMs: 185,
      costUsd: 0.003,
    });
    const finalDecision = await service.recordSampleAndEvaluate(actor, agentId, {
      cohort: 'canary',
      isError: false,
      latencyMs: 180,
      costUsd: 0.003,
    });

    expect(finalDecision.action).toBe('auto_promote');
    expect(finalDecision.canary.status).toBe('promoted');
    expect(finalDecision.canary.percentage).toBe(100);

    // Pure evaluator sanity check on active window before duration elapsed
    const freshOutcome = evaluateCanaryHealth({
      id: 'x',
      organizationId: actor.organizationId,
      agentId,
      baselineVersionNumber: 1,
      canaryVersionNumber: 2,
      percentage: 10,
      durationMinutes: 60,
      successCriteria: {
        maxErrorRatePct: 5,
        maxLatencyDeltaMs: 200,
        maxCostDeltaUsd: 0.05,
        minSamples: 5,
      },
      baselineMetrics: {
        sampleCount: 0,
        errorCount: 0,
        errorRatePct: 0,
        avgLatencyMs: 0,
        avgCostUsd: 0,
      },
      canaryMetrics: {
        sampleCount: 1,
        errorCount: 0,
        errorRatePct: 0,
        avgLatencyMs: 100,
        avgCostUsd: 0.001,
      },
      status: 'active',
      decisionReason: null,
      startedAt: new Date(),
      endedAt: null,
    });
    expect(freshOutcome.action).toBe('continue');
  });
});
