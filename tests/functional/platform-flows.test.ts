import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createNexusCliProgram } from '@nexus/cli';
import { EvaluationRunner, loadEvaluationDatasetVersion } from '@nexus/evaluations';
import { NexusClient } from '@nexus/sdk';
import { type AuthenticatedUser, computeAgentReadinessScorecard } from '@nexus/shared';

import type { AgentRecord, AgentsStore } from '../../apps/api/src/modules/agents/agents.store';
import { CanaryService } from '../../apps/api/src/modules/agents/canary.service';
import type {
  CanaryDeploymentRecord,
  CanaryStore,
} from '../../apps/api/src/modules/agents/canary.store';
import { BudgetsService } from '../../apps/api/src/modules/costs/budgets.service';
import type {
  CostsStore,
  PersistedBudgetLimit,
} from '../../apps/api/src/modules/costs/costs.store';
import { NexusMcpController } from '../../apps/mcp-server/src/server';

class InMemoryCanaryStore implements CanaryStore {
  private readonly records: CanaryDeploymentRecord[] = [];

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
      startedAt: new Date(Date.now() - 120 * 60_000),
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

describe('Functional End-to-End Platform Workflows', () => {
  const actor: AuthenticatedUser = {
    userId: '11111111-1111-4111-8111-111111111111',
    organizationId: '22222222-2222-4222-8222-222222222222',
    email: 'ops@nexus.dev',
    roles: ['admin'],
    permissions: ['agents:read', 'agents:write', 'executions:approve', 'settings:write'],
  };

  it('runs Evaluation -> Readiness Scorecard -> Canary Rollout & Auto-Promote flow', async () => {
    const dataset = loadEvaluationDatasetVersion('v1.1');
    const runner = new EvaluationRunner();
    const evalReport = await runner.runSuite({
      agentVersionId: 'triage-agent-v3',
      cases: dataset.cases.slice(0, 6),
      // Explicit score fixture for rollout mechanics, not a model accuracy measurement.
      executor: (entry) => ({
        output: entry.expectedOutput,
        toolsCalled: [...entry.expectedTools],
      }),
    });

    expect(evalReport.passRate).toBeGreaterThanOrEqual(0.8);

    const scorecard = computeAgentReadinessScorecard({
      status: 'staging',
      budgetLimit: 100,
      modelConfig: {
        provider: 'groq',
        model: 'llama-3.1-8b-instant',
        temperature: 0.1,
        maxTokens: 512,
      },
      evaluationSummary: {
        passRate: evalReport.passRate,
        promptInjectionPassed: true,
        unitTestsPassed: true,
        integrationTestsPassed: true,
      },
    });
    expect(scorecard.status).toBe('ready_for_staging');
    expect(scorecard.evaluationPassed).toBe(true);
    expect(scorecard.readinessScore).toBeGreaterThanOrEqual(80);

    const agentId = '44444444-4444-4444-8444-444444444444';
    const mockAgent: AgentRecord = {
      id: agentId,
      organizationId: actor.organizationId,
      name: 'triage-agent',
      description: 'Triage agent',
      status: 'production',
      version: 2,
      prompt: 'Analyze incident telemetry',
      modelConfig: {
        provider: 'groq',
        model: 'llama-3.1-8b-instant',
        temperature: 0.1,
        maxTokens: 512,
      },
      toolPermissions: ['read_logs'],
      budgetLimit: 100,
      evaluationSummary: { passRate: evalReport.passRate, promptInjectionPassed: true },
      createdBy: actor.userId,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    };

    const canaryService = new CanaryService(new InMemoryCanaryStore(), {
      findAgentByIdScoped: async (): Promise<AgentRecord | undefined> => mockAgent,
    } as unknown as AgentsStore);

    const started = await canaryService.startCanary(actor, agentId, {
      canaryVersionNumber: 3,
      percentage: 10,
      durationMinutes: 60,
      successCriteria: {
        maxErrorRatePct: 10,
        maxLatencyDeltaMs: 300,
        maxCostDeltaUsd: 0.05,
        minSamples: 2,
      },
    });
    expect(started.status).toBe('active');

    await canaryService.recordSampleAndEvaluate(actor, agentId, {
      cohort: 'canary',
      isError: false,
      latencyMs: 120,
      costUsd: 0.002,
    });
    const promoted = await canaryService.recordSampleAndEvaluate(actor, agentId, {
      cohort: 'canary',
      isError: false,
      latencyMs: 110,
      costUsd: 0.002,
    });
    expect(promoted.action).toBe('auto_promote');
    expect(promoted.canary.status).toBe('promoted');
    expect(promoted.canary.percentage).toBe(100);
  });

  it('enforces 80% budget warning and 100% hard block across executions', async () => {
    const budgetRecord: PersistedBudgetLimit = {
      id: 'b-1',
      organizationId: actor.organizationId,
      agentId: null,
      monthlyLimitUsd: 100,
      alertThresholdPct: 80,
      hardLimitPct: 100,
      carryOver: false,
      carriedOverBalanceUsd: 0,
      resetDayOfMonth: 1,
      webhookUrl: null,
      createdBy: actor.userId,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    let currentSpend = 85;
    const mockCostsStore = {
      listBudgetLimitsScoped: async (): Promise<readonly PersistedBudgetLimit[]> => [budgetRecord],
      listCostRecordsScoped: async (): Promise<readonly { total: number }[]> => [
        { total: currentSpend },
      ],
      markBudgetAlertSentScoped: async (): Promise<void> => undefined,
    } as unknown as CostsStore;

    const budgets = new BudgetsService(mockCostsStore);
    const warningCheck = await budgets.checkBudget({
      organizationId: actor.organizationId,
      dto: {
        estimatedAdditionalCostUsd: 5,
        operation: 'new_execution',
      },
    });
    expect(warningCheck.allowed).toBe(true);
    expect(warningCheck.status).toBe('warning');
    expect(warningCheck.alertTriggered).toBe(true);

    currentSpend = 102;
    const blockedCheck = await budgets.checkBudget({
      organizationId: actor.organizationId,
      dto: {
        estimatedAdditionalCostUsd: 1,
        operation: 'new_execution',
      },
    });
    expect(blockedCheck.allowed).toBe(false);
    expect(blockedCheck.status).toBe('exceeded');
  });

  it('completes SDK -> CLI -> MCP read-only governance flow end-to-end', async () => {
    const mockFetch: typeof fetch = async (input): Promise<Response> => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/agents')) {
        return new Response(
          JSON.stringify({
            items: [{ id: 'agent-1', name: 'triage-v1', status: 'production', version: 2 }],
            page: 1,
            limit: 20,
            total: 1,
            hasMore: false,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const client = new NexusClient({
      baseUrl: 'https://nexus-api.onrender.com/api/v1',
      apiKey: 'nexus_live_functional_key',
      fetchImpl: mockFetch,
    });
    const agents = await client.agents.list({ status: 'production' });
    expect(agents.items).toHaveLength(1);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-cli-func-'));
    const cfgPath = path.join(tmpDir, 'config.json');
    const outputs: string[] = [];
    const cli = createNexusCliProgram({
      configPath: cfgPath,
      fetchImpl: mockFetch,
      writeOut: (line) => outputs.push(line),
    });

    await cli.parseAsync([
      'node',
      'nexus',
      'config',
      'set',
      '--base-url',
      'https://nexus-api.onrender.com/api/v1',
      '--api-key',
      'nexus_live_functional_key',
    ]);
    await cli.parseAsync(['node', 'nexus', '--output', 'json', 'agents', 'list']);
    expect(outputs.some((line) => line.includes('triage-v1'))).toBe(true);

    const mcp = new NexusMcpController({
      apiBaseUrl: 'https://nexus-api.onrender.com/api/v1',
      expectedApiKey: 'mcp-secret-123',
      readOnly: true,
      dataProvider: {
        listExecutions: async (): Promise<unknown[]> => [{ id: 'exec-1', status: 'completed' }],
        inspectExecution: async (id): Promise<unknown> => ({ id, steps: [] }),
        listAgents: async (): Promise<unknown[]> => [{ id: 'agent-1', name: 'triage-v1' }],
        listPendingApprovals: async (): Promise<unknown[]> => [],
      },
    });

    const allowedRead = await mcp.invokeToolForTest('nexus_agents_list', {
      headers: { 'x-nexus-api-key': 'mcp-secret-123' },
      limit: 5,
    });
    expect(allowedRead.isError).not.toBe(true);

    const blockedMutation = await mcp.invokeToolForTest('nexus_mutating_action', {
      headers: { 'x-nexus-api-key': 'mcp-secret-123' },
    });
    expect(blockedMutation.isError).toBe(true);

    await fs.rm(tmpDir, { recursive: true, force: true });
  });
});
