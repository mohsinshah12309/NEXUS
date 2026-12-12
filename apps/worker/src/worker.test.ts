import { describe, expect, it, vi } from 'vitest';

import {
  CompensationEngine,
  ExecutionAgent,
  InMemoryRcaBenchmarkStore,
  InvestigationAgent,
  type RemediationPlan,
  RemediationPlanner,
  RootCauseAnalyzer,
  TriageAgent,
} from '@nexus/agent-runtime';
import { type LLMProvider, MockLLMProvider } from '@nexus/ai-core';
import { createDefaultToolRegistry } from '@nexus/tool-registry';

import { RuntimeToolAuthorization } from './activities/runtime-tool-authorization';

import {
  DEFAULT_TEMPORAL_ADDRESS,
  INCIDENT_ACTIVITY_RETRY_POLICY,
  INCIDENT_ACTIVITY_TIMEOUTS,
  InMemoryCheckpointResumeAuditRecorder,
  InMemoryExecutionHistoryStore,
  MAX_CHECKPOINT_RESUMES,
  PostgresExecutionHistoryStore,
  type PostgresQueryExecutor,
  TEMPORAL_NAMESPACE,
  TEMPORAL_TASK_QUEUE,
  computeReconnectDelayMs,
  createExecutionHistoryStoreFromEnv,
  createIncidentActivities,
  createRuntimeIncidentActivities,
  executeIdempotentActivity,
  incidentActivities,
  initializeWorker,
  prepareWorkerCheckpointResume,
  resolveTemporalConfig,
  runWithHeartbeats,
  runWorkerWithReconnect,
} from './index';

describe('Phase 18 Temporal Worker Initialization unit tests', () => {
  it('uses nexus-default namespace, nexus-incident-queue task queue, and localhost:7233 defaults', () => {
    expect(TEMPORAL_NAMESPACE).toBe('nexus-default');
    expect(TEMPORAL_TASK_QUEUE).toBe('nexus-incident-queue');
    expect(DEFAULT_TEMPORAL_ADDRESS).toBe('localhost:7233');
    expect(initializeWorker()).toBe('pending');

    expect(resolveTemporalConfig({})).toEqual({
      address: 'localhost:7233',
      namespace: 'nexus-default',
      taskQueue: 'nexus-incident-queue',
    });

    expect(
      resolveTemporalConfig({
        TEMPORAL_ADDRESS: 'temporal.internal:7233',
        TEMPORAL_NAMESPACE: 'custom-ns',
        TEMPORAL_TASK_QUEUE: 'custom-q',
      })
    ).toEqual({
      address: 'temporal.internal:7233',
      namespace: 'custom-ns',
      taskQueue: 'custom-q',
    });
  });

  it('registers all 5 IncidentInvestigationWorkflow activities cleanly', async () => {
    const sampleInput = {
      executionId: '11111111-1111-4111-8111-111111111111',
      incidentId: '22222222-2222-4222-8222-222222222222',
      organizationId: '33333333-3333-4333-8333-333333333333',
      title: 'Checkout API 502 spike',
      description: 'Elevated 502 errors on checkout-service',
      severity: 'high' as const,
      affectedServices: ['checkout-service'],
    };

    expect(Object.keys(incidentActivities)).toEqual([
      'triageActivity',
      'investigateActivity',
      'planRemediationActivity',
      'executeRemediationActivity',
      'verifyRecoveryActivity',
      'llmCompletionActivity',
    ]);

    const results = await Promise.all([
      incidentActivities.triageActivity(sampleInput),
      incidentActivities.investigateActivity(sampleInput),
      incidentActivities.planRemediationActivity(sampleInput),
      incidentActivities.executeRemediationActivity(sampleInput),
      incidentActivities.verifyRecoveryActivity(sampleInput),
    ]);

    expect(results.map((r) => r.stage)).toEqual([
      'triage',
      'investigate',
      'planRemediation',
      'executeRemediation',
      'verifyRecovery',
    ]);
    expect(results.every((r) => r.status === 'completed')).toBe(true);
  });

  it('applies bounded exponential backoff on reconnect failures and stops cleanly on abort', async () => {
    expect(computeReconnectDelayMs(1, 1000, 30000)).toBe(1000);
    expect(computeReconnectDelayMs(2, 1000, 30000)).toBe(2000);
    expect(computeReconnectDelayMs(3, 1000, 30000)).toBe(4000);
    expect(computeReconnectDelayMs(6, 1000, 30000)).toBe(30000);

    const delays: number[] = [];
    const abortController = new AbortController();
    let calls = 0;

    await runWorkerWithReconnect({
      baseDelayMs: 500,
      maxDelayMs: 5000,
      maxReconnectAttempts: 5,
      signal: abortController.signal,
      delayFn: async (ms) => {
        delays.push(ms);
      },
      createWorker: async (config) => {
        calls += 1;
        if (calls < 3) {
          throw new Error(`Dial failed #${calls}`);
        }
        return {
          worker: {} as never,
          connection: {} as never,
          config,
          runPromise: Promise.resolve().then(() => {
            abortController.abort();
          }),
          shutdown: vi.fn(async () => undefined),
        };
      },
    });

    expect(calls).toBe(3);
    expect(delays).toEqual([500, 1000]);
  });

  it('Phase 19: configures retry policy (5 attempts, 1s, backoff 2) & timeouts (30s / 5m), emits heartbeats, enforces idempotency, and tracks LLM tokens', async () => {
    expect(INCIDENT_ACTIVITY_RETRY_POLICY).toEqual({
      maximumAttempts: 5,
      initialInterval: '1s',
      backoffCoefficient: 2,
    });
    expect(INCIDENT_ACTIVITY_TIMEOUTS).toEqual({
      startToCloseTimeout: '30s',
      scheduleToCloseTimeout: '5m',
      heartbeatTimeout: '60s',
    });

    // Heartbeats emitted continuously during long-running operations
    const heartbeats: unknown[] = [];
    const hbOutcome = await runWithHeartbeats({
      stepName: 'long-diagnostic',
      heartbeatIntervalMs: 15,
      heartbeatFn: (detail) => {
        heartbeats.push(detail);
      },
      work: async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));
        return 'ok';
      },
    });
    expect(hbOutcome).toBe('ok');
    expect(heartbeats.length).toBeGreaterThanOrEqual(2);

    // Idempotent activity retry/re-invocation executes side effects only once and persists history
    const historyStore = new InMemoryExecutionHistoryStore();
    let sideEffectCount = 0;

    await expect(
      executeIdempotentActivity({
        executionId: 'exec-retry-1',
        organizationId: 'org-1',
        stepName: 'restart-service',
        idempotencyKey: 'exec-retry-1:restart-service',
        historyStore,
        execute: async () => {
          sideEffectCount += 1;
          throw new Error('Transient network error');
        },
      })
    ).rejects.toThrow('Transient network error');

    const firstSuccess = await executeIdempotentActivity({
      executionId: 'exec-retry-1',
      organizationId: 'org-1',
      stepName: 'restart-service',
      idempotencyKey: 'exec-retry-1:restart-service',
      historyStore,
      execute: async () => {
        sideEffectCount += 1;
        return { result: { restarted: true } };
      },
    });
    expect(firstSuccess.reusedCachedResult).toBe(false);
    expect(sideEffectCount).toBe(2);

    const replay = await executeIdempotentActivity({
      executionId: 'exec-retry-1',
      organizationId: 'org-1',
      stepName: 'restart-service',
      idempotencyKey: 'exec-retry-1:restart-service',
      historyStore,
      execute: async () => {
        sideEffectCount += 1;
        return { result: { restarted: true } };
      },
    });
    expect(replay.reusedCachedResult).toBe(true);
    expect(replay.result).toEqual({ restarted: true });
    expect(sideEffectCount).toBe(2);

    // Custom LLM completion activity counts tokens, masks secrets, and persists to execution history
    const activityBeats: unknown[] = [];
    const customActivities = createIncidentActivities({
      historyStore,
      llmProvider: new MockLLMProvider(),
      heartbeatIntervalMs: 20,
      heartbeatFn: (d) => activityBeats.push(d),
    });

    const llmFirst = await customActivities.llmCompletionActivity({
      executionId: 'exec-llm-1',
      organizationId: 'org-1',
      stepName: 'triage-llm',
      prompt: 'Analyze outage with token Bearer super-secret-jwt-value',
      modelConfig: { provider: 'ollama', model: 'mock', temperature: 0.1, maxTokens: 200 },
    });
    expect(llmFirst.reusedCachedResult).toBe(false);
    expect(llmFirst.content).not.toContain('super-secret-jwt-value');
    expect(llmFirst.usage.inputTokens).toBeGreaterThan(0);
    expect(llmFirst.usage.outputTokens).toBeGreaterThan(0);
    expect(llmFirst.usage.totalTokens).toBe(
      llmFirst.usage.inputTokens + llmFirst.usage.outputTokens
    );
    expect(activityBeats.length).toBeGreaterThanOrEqual(2);

    const llmRepeat = await customActivities.llmCompletionActivity({
      executionId: 'exec-llm-1',
      organizationId: 'org-1',
      stepName: 'triage-llm',
      prompt: 'Analyze outage with token Bearer super-secret-jwt-value',
    });
    expect(llmRepeat.reusedCachedResult).toBe(true);
    expect(llmRepeat.usage).toEqual(llmFirst.usage);

    const persisted = await historyStore.findCompletedStep('exec-llm-1', 'exec-llm-1:triage-llm');
    expect(persisted?.tokenUsage).toEqual(llmFirst.usage);
  });

  it('Phase 21: delegates triageActivity cleanly to TriageAgent when configured', async () => {
    const jsonProvider: LLMProvider = {
      name: 'mock',
      complete: async () => ({
        content: JSON.stringify({
          severityAssessment: 'high',
          affectedServices: ['orders-api'],
          urgency: 'high',
          suggestedTools: ['read-logs', 'read-deployments'],
          confidence: 0.62,
          reasoning: 'Requires human triage confirmation',
        }),
        provider: 'mock',
        model: 'mock',
        usage: { inputTokens: 80, outputTokens: 40, totalTokens: 120 },
        durationMs: 10,
      }),
    };

    const triageAgent = new TriageAgent({ llmProvider: jsonProvider });
    const historyStore = new InMemoryExecutionHistoryStore();
    const activities = createIncidentActivities({ historyStore, triageAgent });

    const out = await activities.triageActivity({
      executionId: 'exec-triage-worker-1',
      incidentId: 'inc-worker-1',
      organizationId: 'org-worker-1',
      title: 'Orders intermittent failure',
      description: 'Sporadic timeouts',
      severity: 'medium',
      affectedServices: ['orders-api'],
      agentId: 'agent-triage-worker',
    });

    expect(out.triageResult?.escalateToHumanTriage).toBe(true);
    expect(out.triageResult?.routingDecision).toBe('human_triage');
    expect(out.reusedCachedResult).toBe(false);
  });

  it('Phase 22: delegates investigateActivity cleanly to InvestigationAgent when configured', async () => {
    let turn = 0;
    const invProvider: LLMProvider = {
      name: 'mock',
      complete: async (): ReturnType<LLMProvider['complete']> => {
        turn += 1;
        if (turn === 1) {
          return {
            content: JSON.stringify({
              action: 'call_tool',
              toolName: 'read-logs',
              toolInput: { service: 'orders-api' },
              rationale: 'Inspect logs',
            }),
            provider: 'mock',
            model: 'mock',
            usage: { inputTokens: 60, outputTokens: 20, totalTokens: 80 },
            durationMs: 5,
          };
        }
        return {
          content: JSON.stringify({
            action: 'conclude',
            possibleCauses: [
              {
                cause: 'Database timeout after deployment',
                evidence: ['read-logs shows pool exhaustion'],
                confidence: 0.85,
              },
            ],
            summary: 'Identified DB pool timeout cause.',
          }),
          provider: 'mock',
          model: 'mock',
          usage: { inputTokens: 70, outputTokens: 30, totalTokens: 100 },
          durationMs: 5,
        };
      },
    };

    const investigationAgent = new InvestigationAgent({ llmProvider: invProvider });
    const historyStore = new InMemoryExecutionHistoryStore();
    const activities = createIncidentActivities({ historyStore, investigationAgent });

    const out = await activities.investigateActivity({
      executionId: 'exec-inv-worker-1',
      incidentId: 'inc-inv-worker-1',
      organizationId: 'org-worker-1',
      title: 'Orders timeout',
      description: '504s in checkout flow',
      severity: 'high',
      affectedServices: ['orders-api'],
    });

    expect(out.investigationResult?.possibleCauses).toHaveLength(1);
    expect(out.investigationResult?.distinctToolsUsed).toContain('read-logs');
  });

  it('Phase 23: synthesizes ranked RootCauseHypothesis[] via planRemediationActivity and stores benchmark record', async () => {
    const rcaProvider: LLMProvider = {
      name: 'mock',
      complete: async () => ({
        content: JSON.stringify({
          hypotheses: [
            {
              cause: 'Connection pool exhaustion on primary DB',
              evidence: {
                logSnippets: ['read-logs: connection pool saturated'],
                deploymentTimestamps: ['2026-12-04T08:00:00Z'],
                runbookReferences: ['runbooks/db-pool.md'],
              },
              confidence: 0.9,
              confidenceExplanation: 'Log errors and deployment timing align directly.',
              suggestedRemediation: 'Rollback deployment rev-2026.12',
            },
          ],
          humanReadableSummary:
            'Top root cause (90%): DB connection pool exhausted by recent deploy. Approve rollback.',
        }),
        provider: 'mock',
        model: 'mock',
        usage: { inputTokens: 90, outputTokens: 50, totalTokens: 140 },
        durationMs: 6,
      }),
    };

    const invProvider: LLMProvider = {
      name: 'mock',
      complete: async () => ({
        content: JSON.stringify({
          action: 'conclude',
          possibleCauses: [
            {
              cause: 'Connection pool exhaustion',
              evidence: ['read-logs: pool saturated'],
              confidence: 0.88,
            },
          ],
          summary: 'Pool exhausted',
        }),
        provider: 'mock',
        model: 'mock',
        usage: { inputTokens: 50, outputTokens: 25, totalTokens: 75 },
        durationMs: 3,
      }),
    };

    const benchmarkStore = new InMemoryRcaBenchmarkStore();
    const historyStore = new InMemoryExecutionHistoryStore();
    const activities = createIncidentActivities({
      historyStore,
      investigationAgent: new InvestigationAgent({ llmProvider: invProvider }),
      rootCauseAnalyzer: new RootCauseAnalyzer({ llmProvider: rcaProvider, benchmarkStore }),
    });

    const stageInput = {
      executionId: 'exec-rca-pipeline-1',
      incidentId: 'inc-rca-pipeline-1',
      organizationId: 'org-worker-1',
      title: 'Orders DB exhaustion',
      description: 'Pool full across all pods',
      severity: 'critical' as const,
      affectedServices: ['orders-api'],
    };

    await activities.investigateActivity(stageInput);
    const rcaStage = await activities.planRemediationActivity(stageInput);

    expect(rcaStage.rcaResult?.topHypothesis.confidence).toBe(0.9);
    expect(rcaStage.rcaResult?.humanReadableSummary).toContain('90%');

    const stored = await benchmarkStore.findByExecutionId('org-worker-1', 'exec-rca-pipeline-1');
    expect(stored?.hypotheses).toHaveLength(1);
  });

  it('Phase 24: generates a RemediationPlan via RemediationPlanner in planRemediationActivity', async () => {
    const planProvider: LLMProvider = {
      name: 'mock',
      complete: async () => ({
        content: JSON.stringify({
          steps: [
            {
              stepId: 's1',
              order: 1,
              toolName: 'restart-service',
              toolInput: {
                service: 'orders-api',
                environment: 'staging',
                reason: 'Clear stuck connection pool handles',
              },
              description: 'Restart orders-api staging pods',
              estimatedDurationSeconds: 45,
              rollbackAction: {
                toolName: 'scale-resource',
                toolInput: { service: 'orders-api', replicas: 4, reason: 'Compensate capacity' },
                description: 'Restore capacity',
              },
            },
          ],
          rollbackSummary: 'Scale orders-api back up if restart degrades latency.',
        }),
        provider: 'mock',
        model: 'mock',
        usage: { inputTokens: 60, outputTokens: 40, totalTokens: 100 },
        durationMs: 4,
      }),
    };
    const rcaProvider: LLMProvider = {
      name: 'mock',
      complete: async () => ({
        content: JSON.stringify({
          hypotheses: [
            {
              cause: 'Stuck consumer pool',
              evidence: {
                logSnippets: ['read-logs: pool wait timeout'],
                deploymentTimestamps: [],
                runbookReferences: [],
              },
              confidence: 0.85,
              confidenceExplanation: 'Log matches timeout pattern.',
              suggestedRemediation: 'Restart orders-api',
            },
          ],
          humanReadableSummary: 'Restart orders-api to recover pool.',
        }),
        provider: 'mock',
        model: 'mock',
        usage: { inputTokens: 50, outputTokens: 30, totalTokens: 80 },
        durationMs: 3,
      }),
    };
    const invProvider: LLMProvider = {
      name: 'mock',
      complete: async () => ({
        content: JSON.stringify({
          action: 'conclude',
          possibleCauses: [
            {
              cause: 'Stuck consumer pool',
              evidence: ['read-logs: pool wait timeout'],
              confidence: 0.85,
            },
          ],
          summary: 'Pool stuck',
        }),
        provider: 'mock',
        model: 'mock',
        usage: { inputTokens: 40, outputTokens: 20, totalTokens: 60 },
        durationMs: 2,
      }),
    };

    const historyStore = new InMemoryExecutionHistoryStore();
    const activities = createIncidentActivities({
      historyStore,
      investigationAgent: new InvestigationAgent({ llmProvider: invProvider }),
      rootCauseAnalyzer: new RootCauseAnalyzer({ llmProvider: rcaProvider }),
      remediationPlanner: new RemediationPlanner({ llmProvider: planProvider }),
      executionAgent: new ExecutionAgent(),
    });

    const input = {
      executionId: 'exec-plan-worker-1',
      incidentId: 'inc-plan-worker-1',
      organizationId: 'org-worker-1',
      title: 'Orders pool hang',
      description: 'Consumer workers hung',
      severity: 'high' as const,
      affectedServices: ['orders-api'],
    };

    await activities.investigateActivity(input);
    const out = await activities.planRemediationActivity(input);

    expect(out.remediationPlan?.riskLevel).toBe('high');
    expect(out.remediationPlan?.requiresHumanApproval).toBe(true);
    expect(out.remediationPlan?.rollbackPlan.orderedRollbackSteps).toHaveLength(1);

    const execOut = await activities.executeRemediationActivity({
      ...input,
      agentId: 'worker-exec-1',
      approvalStatus: 'approved',
      approvalExpiresAt: new Date(Date.now() + 3600000).toISOString(),
    });
    expect(execOut.executionResult?.agentIdentity).toBe(
      'agent-executor-org-worker-1-worker-exec-1'
    );
    expect(execOut.executionResult?.status).toBe('completed');
  });

  it('Phase 31: automatically compensates steps 1-2 in reverse LIFO order when 3-step plan fails on step 3', async () => {
    const failingPlan: RemediationPlan = {
      id: 'plan-3step-fail',
      status: 'pending_approval',
      agentId: 'planner',
      autoApproved: false,
      estimatedDurationSeconds: 30,
      tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      traceSpanId: 'trace',
      incidentStateSnapshot: { status: 'investigating', updatedAt: new Date().toISOString() },
      workflowDraft: {
        workflowId: 'draft',
        name: 'test',
        description: 'test',
        approvalStatus: 'pending_approval',
        triggers: [],
        steps: [],
      },
      executionId: 'exec-3step-saga',
      organizationId: 'org-saga-1',
      incidentId: 'inc-saga-1',
      riskLevel: 'medium',
      requiresHumanApproval: true,
      steps: [
        {
          stepId: 'step-1',
          order: 1,
          toolName: 'scale-resource',
          toolInput: { resource: 'orders-api', replicas: 6 },
          description: 'Scale orders-api replicas',
          estimatedDurationSeconds: 10,
          rollbackAction: {
            toolName: 'scale-resource',
            toolInput: { resource: 'orders-api', replicas: 2 },
            description: 'Restore 2 replicas',
          },
        },
        {
          stepId: 'step-2',
          order: 2,
          toolName: 'restart-service',
          toolInput: { service: 'orders-api' },
          description: 'Restart orders-api',
          estimatedDurationSeconds: 10,
          rollbackAction: {
            toolName: 'rollback-deployment',
            toolInput: { service: 'orders-api', targetRevision: 'prev' },
            description: 'Rollback orders-api',
          },
        },
        {
          stepId: 'step-3',
          order: 3,
          toolName: 'rollback-deployment',
          toolInput: { service: 'checkout-api' },
          description: 'Rollback unauthorized tool',
          estimatedDurationSeconds: 10,
          rollbackAction: {
            toolName: 'restart-service',
            toolInput: { service: 'checkout-api' },
            description: 'Restore checkout-api',
          },
        },
      ],
      rollbackPlan: {
        summary: 'Reverse execution',
        orderedRollbackSteps: [
          {
            forStepId: 'step-3',
            rollbackOrder: 1,
            toolName: 'restart-service',
            toolInput: { service: 'checkout-api' },
            description: 'Restore checkout-api',
          },
          {
            forStepId: 'step-2',
            rollbackOrder: 2,
            toolName: 'rollback-deployment',
            toolInput: { service: 'orders-api', targetRevision: 'prev' },
            description: 'Rollback orders-api',
          },
          {
            forStepId: 'step-1',
            rollbackOrder: 3,
            toolName: 'scale-resource',
            toolInput: { resource: 'orders-api', replicas: 2 },
            description: 'Restore 2 replicas',
          },
        ],
      },
      costEstimate: {
        tokenCostUsd: 0.01,
        infrastructureCostUsd: 0,
        currency: 'USD',
        totalEstimatedCostUsd: 0.01,
      },
      createdAt: new Date().toISOString(),
    };

    const compensationEngine = new CompensationEngine();
    const activities = createIncidentActivities({
      historyStore: new InMemoryExecutionHistoryStore(),
      executionAgent: new ExecutionAgent(),
      compensationEngine,
    });

    const out = await activities.executeRemediationActivity({
      executionId: 'exec-3step-saga',
      incidentId: 'inc-saga-1',
      organizationId: 'org-saga-1',
      title: 'Outage',
      description: 'Pool exhausted',
      severity: 'high',
      affectedServices: ['orders-api'],
      approvalStatus: 'approved',
      approvalExpiresAt: new Date(Date.now() + 3600000).toISOString(),
      toolPermissions: ['scale-resource', 'restart-service'], // step-3 rollback-deployment denied!
      remediationPlan: failingPlan,
    });

    expect(out.executionResult?.status).toBe('compensation_required');
    expect(out.executionResult?.failedStepId).toBe('step-3');
    expect(out.compensationReport?.status).toBe('compensated');
    expect(out.compensationReport?.compensatedStepIds).toEqual(['step-2', 'step-1']);
  });

  it('Phase 34: resumes on a backup worker after worker-1 crash from last completed activity, regenerates expired keys, and caps at 10 resumes', async () => {
    const { InMemoryIdempotencyStore } = await import('@nexus/shared');
    const sharedHistoryStore = new InMemoryExecutionHistoryStore();
    const idempotencyStore = new InMemoryIdempotencyStore();
    const auditRecorder = new InMemoryCheckpointResumeAuditRecorder();

    let worker1TriageRuns = 0;
    const worker1 = createIncidentActivities({
      historyStore: sharedHistoryStore,
      triageAgent: new TriageAgent({
        llmProvider: {
          name: 'mock',
          complete: async (): ReturnType<LLMProvider['complete']> => {
            worker1TriageRuns += 1;
            return {
              content: JSON.stringify({
                severityAssessment: 'high',
                affectedServices: ['orders-db'],
                urgency: 'high',
                suggestedTools: ['read-logs'],
                confidence: 0.85,
                reasoning: 'DB pool saturated',
              }),
              provider: 'mock',
              model: 'mock',
              usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20 },
              durationMs: 2,
            };
          },
        },
      }),
    });

    const workflowInput = {
      executionId: 'exec-crash-resume-1',
      incidentId: 'inc-crash-1',
      organizationId: 'org-crash-1',
      title: 'Worker crash mid-workflow',
      description: 'Simulated crash after triage & investigate',
      severity: 'high' as const,
      affectedServices: ['orders-db'],
    };

    // Worker 1 finishes triage & investigate, then crashes before planRemediation
    const w1Triage = await worker1.triageActivity(workflowInput);
    const w1Investigate = await worker1.investigateActivity(workflowInput);
    expect(w1Triage.reusedCachedResult).toBe(false);
    expect(w1Investigate.reusedCachedResult).toBe(false);
    expect(worker1TriageRuns).toBe(1);

    // Prepare checkpoint resume on Worker 2 (regenerates missing/expired idempotency keys & audits)
    const resumeInfo = await prepareWorkerCheckpointResume({
      executionId: workflowInput.executionId,
      organizationId: workflowInput.organizationId,
      orderedSteps: [
        'triage',
        'investigate',
        'planRemediation',
        'executeRemediation',
        'verifyRecovery',
      ],
      historyStore: sharedHistoryStore,
      idempotencyStore,
      existingResumeCount: 0,
      reason: 'worker_crash_redelivery',
      workerId: 'worker-2-standby',
      auditRecorder,
    });

    expect(resumeInfo.resumedFrom).toBe('investigate');
    expect(resumeInfo.completedSteps).toEqual(['triage', 'investigate']);
    expect(resumeInfo.pendingSteps).toEqual([
      'planRemediation',
      'executeRemediation',
      'verifyRecovery',
    ]);
    expect(resumeInfo.resumeCount).toBe(1);
    expect(resumeInfo.stepIdempotencyKeys.every((k) => k.regenerated)).toBe(true);
    expect(auditRecorder.entries[0]?.action).toBe('EXECUTION_RESUMED');

    // Worker 2 replays activities sharing historyStore -> completed steps reuse cache (zero re-execution)
    let worker2TriageRuns = 0;
    const worker2 = createIncidentActivities({
      historyStore: sharedHistoryStore,
      triageAgent: new TriageAgent({
        llmProvider: {
          name: 'mock',
          complete: async (): ReturnType<LLMProvider['complete']> => {
            worker2TriageRuns += 1;
            return {
              content: JSON.stringify({
                severityAssessment: 'low',
                affectedServices: [],
                urgency: 'low',
                suggestedTools: [],
                confidence: 0.5,
                reasoning: 'Should not run',
              }),
              provider: 'mock',
              model: 'mock',
              usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
              durationMs: 1,
            };
          },
        },
      }),
    });

    const w2Triage = await worker2.triageActivity(workflowInput);
    const w2Investigate = await worker2.investigateActivity(workflowInput);
    const w2Plan = await worker2.planRemediationActivity(workflowInput);
    expect(w2Triage.reusedCachedResult).toBe(true);
    expect(w2Investigate.reusedCachedResult).toBe(true);
    expect(w2Plan.reusedCachedResult).toBe(false);
    expect(worker2TriageRuns).toBe(0);

    // Exceeding MAX_CHECKPOINT_RESUMES (10) throws & audits
    await expect(
      prepareWorkerCheckpointResume({
        executionId: workflowInput.executionId,
        organizationId: workflowInput.organizationId,
        orderedSteps: ['triage'],
        historyStore: sharedHistoryStore,
        existingResumeCount: MAX_CHECKPOINT_RESUMES,
        reason: 'retry_loop',
        workerId: 'worker-2-standby',
        auditRecorder,
      })
    ).rejects.toThrow(`max ${MAX_CHECKPOINT_RESUMES} resumes`);
    expect(auditRecorder.entries[1]?.action).toBe('EXECUTION_RESUME_LIMIT_EXCEEDED');
  });

  it('Phase 66: persists and replays steps across worker instances via PostgresExecutionHistoryStore and selects store by DATABASE_URL', async () => {
    const logs: string[] = [];
    const memoryStore = createExecutionHistoryStoreFromEnv(
      {},
      {
        info: (msg) => logs.push(`info:${msg}`),
        warn: (msg) => logs.push(`warn:${msg}`),
        error: (msg) => logs.push(`error:${msg}`),
      }
    );
    expect(memoryStore).toBeInstanceOf(InMemoryExecutionHistoryStore);
    expect(logs.some((line) => line.includes('DATABASE_URL is not configured'))).toBe(true);

    const pgLogs: string[] = [];
    const pgStoreFromEnv = createExecutionHistoryStoreFromEnv(
      { DATABASE_URL: 'postgresql://nexus:super-secret@localhost:5432/nexus_relational' },
      {
        info: (msg, meta) => pgLogs.push(`info:${msg}:${JSON.stringify(meta ?? {})}`),
        warn: (msg) => pgLogs.push(`warn:${msg}`),
        error: (msg) => pgLogs.push(`error:${msg}`),
      }
    );
    expect(pgStoreFromEnv).toBeInstanceOf(PostgresExecutionHistoryStore);
    expect(pgLogs.join('\n')).not.toContain('super-secret');

    // Simulate persistent PostgreSQL rows shared across two independent worker processes
    const persistedRows = new Map<string, Record<string, unknown>>();
    const sqlHistory: string[] = [];
    const fakeExecutor: PostgresQueryExecutor = {
      query: async <TRow extends Record<string, unknown>>(
        queryText: string,
        values: unknown[] = []
      ): Promise<{ readonly rows: readonly TRow[] }> => {
        sqlHistory.push(queryText.trim());
        if (queryText.includes('INSERT INTO worker_execution_checkpoints')) {
          const [
            executionId,
            organizationId,
            stepName,
            idempotencyKey,
            attempt,
            status,
            resultJson,
            tokenUsageJson,
            durationMs,
            completedAt,
          ] = values;
          const key = `${String(executionId)}:${String(idempotencyKey)}`;
          if (!persistedRows.has(key)) {
            persistedRows.set(key, {
              execution_id: executionId,
              organization_id: organizationId,
              step_name: stepName,
              idempotency_key: idempotencyKey,
              attempt,
              status,
              result: JSON.parse(String(resultJson)),
              token_usage: tokenUsageJson !== null ? JSON.parse(String(tokenUsageJson)) : null,
              duration_ms: durationMs,
              completed_at: completedAt,
            });
          }
          return { rows: [] };
        }
        if (queryText.includes('FROM worker_execution_checkpoints')) {
          const [executionId, idempotencyKey] = values;
          const row = persistedRows.get(`${String(executionId)}:${String(idempotencyKey)}`);
          return { rows: row !== undefined ? [row as TRow] : [] };
        }
        return { rows: [] };
      },
    };

    const worker1Store = new PostgresExecutionHistoryStore({ executor: fakeExecutor });
    let execCount = 0;
    const first = await executeIdempotentActivity({
      executionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      organizationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      stepName: 'triage',
      idempotencyKey: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:triage',
      historyStore: worker1Store,
      execute: async () => {
        execCount += 1;
        return {
          result: { stage: 'triage', summary: 'DB pool saturated' },
          tokenUsage: { inputTokens: 12, outputTokens: 8, totalTokens: 20 },
        };
      },
    });
    expect(first.reusedCachedResult).toBe(false);
    expect(execCount).toBe(1);
    expect(
      sqlHistory.some((q) => q.includes('CREATE TABLE IF NOT EXISTS worker_execution_checkpoints'))
    ).toBe(true);
    expect(sqlHistory.some((q) => q.includes('INSERT INTO execution_steps'))).toBe(true);

    // Brand-new store instance (simulating worker process restart) finds persisted checkpoint
    const worker2Store = new PostgresExecutionHistoryStore({ executor: fakeExecutor });
    const replayed = await executeIdempotentActivity({
      executionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      organizationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      stepName: 'triage',
      idempotencyKey: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:triage',
      historyStore: worker2Store,
      execute: async () => {
        execCount += 1;
        return { result: { stage: 'triage', summary: 'Should never re-run' } };
      },
    });
    expect(replayed.reusedCachedResult).toBe(true);
    expect(replayed.result).toEqual({ stage: 'triage', summary: 'DB pool saturated' });
    expect(replayed.tokenUsage).toEqual({ inputTokens: 12, outputTokens: 8, totalTokens: 20 });
    expect(execCount).toBe(1);
  });

  it('Phase 66: createRuntimeIncidentActivities wires real agents end-to-end instead of canned strings', async () => {
    let llmCalls = 0;
    const scriptedProvider: LLMProvider = {
      name: 'mock',
      complete: async (): ReturnType<LLMProvider['complete']> => {
        llmCalls += 1;
        if (llmCalls === 1) {
          return {
            content: JSON.stringify({
              severityAssessment: 'high',
              affectedServices: ['checkout-api'],
              urgency: 'high',
              suggestedTools: ['read-logs'],
              confidence: 0.91,
              reasoning: 'Error spike isolated to checkout-api',
            }),
            provider: 'mock',
            model: 'mock',
            usage: { inputTokens: 40, outputTokens: 20, totalTokens: 60 },
            durationMs: 3,
          };
        }
        if (llmCalls === 2) {
          return {
            content: JSON.stringify({
              action: 'conclude',
              possibleCauses: [
                {
                  cause: 'Checkout worker deadlock',
                  evidence: ['read-logs: thread deadlock in worker pool'],
                  confidence: 0.89,
                },
              ],
              summary: 'Checkout worker pool deadlocked.',
            }),
            provider: 'mock',
            model: 'mock',
            usage: { inputTokens: 50, outputTokens: 25, totalTokens: 75 },
            durationMs: 3,
          };
        }
        if (llmCalls === 3) {
          return {
            content: JSON.stringify({
              hypotheses: [
                {
                  cause: 'Checkout worker deadlock',
                  evidence: {
                    logSnippets: ['read-logs: thread deadlock'],
                    deploymentTimestamps: [],
                    runbookReferences: [],
                  },
                  confidence: 0.9,
                  confidenceExplanation: 'Log deadlock lines match incident onset.',
                  suggestedRemediation: 'Restart checkout-api',
                },
              ],
              humanReadableSummary: 'Top root cause (90%): restart checkout-api.',
            }),
            provider: 'mock',
            model: 'mock',
            usage: { inputTokens: 60, outputTokens: 30, totalTokens: 90 },
            durationMs: 3,
          };
        }
        return {
          content: JSON.stringify({
            steps: [
              {
                stepId: 's1',
                order: 1,
                toolName: 'restart-service',
                toolInput: {
                  service: 'checkout-api',
                  environment: 'staging',
                  reason: 'Clear worker deadlock',
                },
                description: 'Restart checkout-api service',
                estimatedDurationSeconds: 30,
                rollbackAction: {
                  toolName: 'scale-resource',
                  toolInput: { service: 'checkout-api', replicas: 3, reason: 'Restore capacity' },
                  description: 'Restore capacity',
                },
              },
            ],
            rollbackSummary: 'Scale checkout-api if restart fails.',
          }),
          provider: 'mock',
          model: 'mock',
          usage: { inputTokens: 55, outputTokens: 35, totalTokens: 90 },
          durationMs: 3,
        };
      },
    };

    const runtimeActivities = createRuntimeIncidentActivities(
      {},
      {
        historyStore: new InMemoryExecutionHistoryStore(),
        llmProvider: scriptedProvider,
        toolRegistry: createDefaultToolRegistry(), // Explicit dry-run fixture; runtime defaults never simulate evidence.
        runtimeToolAuthorization: new RuntimeToolAuthorization({
          load: vi.fn().mockResolvedValue({
            toolPermissions: [
              'read-logs',
              'read-deployments',
              'read-runbooks',
              'restart-service',
              'scale-resource',
            ],
            scopes: ['resource:checkout-api'],
            explicitlyDenied: false,
            approvalValid: true,
            policies: [],
          }),
        }),
      }
    );

    const input = {
      agentId: 'runtime-agent',
      executionId: 'exec-runtime-agents-1',
      incidentId: 'inc-runtime-agents-1',
      organizationId: 'org-runtime-1',
      title: 'Checkout deadlock',
      description: 'Requests timing out',
      severity: 'high' as const,
      affectedServices: ['checkout-api'],
    };

    const triage = await runtimeActivities.triageActivity(input);
    const investigate = await runtimeActivities.investigateActivity(input);
    const plan = await runtimeActivities.planRemediationActivity(input);
    const exec = await runtimeActivities.executeRemediationActivity({
      ...input,
      approvalStatus: 'approved',
      approvalExpiresAt: new Date(Date.now() + 3600000).toISOString(),
    });

    expect(llmCalls).toBe(4);
    expect(triage.triageResult?.routingDecision).toBe('proceed_investigation');
    expect(investigate.investigationResult?.possibleCauses[0]?.cause).toBe(
      'Checkout worker deadlock'
    );
    expect(plan.rcaResult?.topHypothesis.confidence).toBe(0.9);
    expect(plan.remediationPlan?.steps).toHaveLength(1);
    expect(exec.executionResult?.status).toBe('completed');
  });
});
