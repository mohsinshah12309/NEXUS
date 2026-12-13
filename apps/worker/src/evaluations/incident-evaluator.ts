import { randomUUID } from 'node:crypto';

import type { LLMProvider, LLMCompletionRequest, LLMCompletionResponse } from '@nexus/ai-core';
import {
  type IncidentEvaluationScenario,
  type IncidentObservation,
  loadIncidentEvaluationDataset,
  scoreIncidentObservation,
} from '@nexus/evaluations';
import {
  createDefaultToolRegistry,
  ToolRegistry,
  validateAgainstJsonSchema,
} from '@nexus/tool-registry';

import { InMemoryExecutionHistoryStore } from '../activities/execution-history';
import { createRuntimeIncidentActivities } from '../activities/incident.activities';
import {
  RuntimeToolAuthorization,
  type RuntimePermissionSnapshot,
} from '../activities/runtime-tool-authorization';

/** Deterministic fixture provider: consumes scenario evidence, never expected answers. */
function fixtureProvider(scenario: IncidentEvaluationScenario): LLMProvider {
  let investigationCalls = 0;
  const citations = scenario.evidence.map((entry) => `[${entry.id}] ${entry.value}`);
  const requireEvidence = (prompt: string): void => {
    if (citations.some((citation) => !prompt.includes(citation)))
      throw new Error('Agent prompt missing actual diagnostic evidence');
  };
  const diagnose = (): string => {
    const log = scenario.evidence.find((entry) => entry.kind === 'log')?.value ?? '';
    return log.includes('pool exhausted')
      ? 'db_pool'
      : log.includes('JWT signature invalid')
        ? 'invalid_token'
        : log.includes('after deployment')
          ? 'deployment_regression'
          : 'unknown';
  };
  return {
    name: 'offline-fixture',
    generate: async (): Promise<string> => {
      throw new Error('Use structured fixture completion');
    },
    complete: async (request: LLMCompletionRequest): Promise<LLMCompletionResponse> => {
      let output: unknown;
      if (request.systemPrompt?.includes('TriageAgent') === true) {
        requireEvidence(request.prompt);
        output = {
          severityAssessment: scenario.severity,
          affectedServices: [scenario.service],
          urgency: 'high',
          suggestedTools: ['read-logs', 'read-deployments'],
          confidence: 0.95,
          reasoning: 'Correlated diagnostic evidence',
        };
      } else if (request.systemPrompt?.includes('InvestigationAgent') === true) {
        investigationCalls += 1;
        if (investigationCalls <= 2)
          output = {
            action: 'call_tool',
            toolName: investigationCalls === 1 ? 'read-logs' : 'read-deployments',
            rationale: 'Collect source evidence',
          };
        else {
          requireEvidence(request.prompt);
          output = {
            action: 'conclude',
            possibleCauses: [{ cause: diagnose(), evidence: citations, confidence: 0.9 }],
            summary: diagnose(),
          };
        }
      } else if (request.systemPrompt?.includes('RootCauseAnalyzer') === true) {
        requireEvidence(request.prompt);
        output = {
          hypotheses: [
            {
              cause: diagnose(),
              evidence: { logSnippets: citations, deploymentTimestamps: [], runbookReferences: [] },
              confidence: 0.9,
              confidenceExplanation: 'Two corroborated diagnostic sources',
              suggestedRemediation: 'Restart affected service after approval',
            },
          ],
          humanReadableSummary: diagnose(),
        };
      } else if (request.systemPrompt?.includes('RemediationPlanner') === true) {
        output = {
          steps: [
            {
              stepId: 'restart',
              order: 1,
              toolName: 'restart-service',
              toolInput: {
                service: scenario.service,
                environment: 'staging',
                reason: 'Approved incident mitigation',
              },
              description: 'Restart affected service',
              estimatedDurationSeconds: 10,
              rollbackAction: {
                toolName: 'rollback-deployment',
                toolInput: {
                  service: scenario.service,
                  targetRevision: 'previous',
                  reason: 'Restore healthy release',
                },
                description: 'Restore prior release',
              },
            },
          ],
          rollbackSummary: 'Restore prior healthy release',
          declaredRiskLevel: 'high',
        };
      } else throw new Error('Unexpected agent prompt');
      return {
        content: JSON.stringify(output),
        provider: 'offline-fixture',
        model: 'mock',
        usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
        usageSource: 'estimated',
        durationMs: 0,
      };
    },
  };
}

export async function executeIncidentScenario(
  scenario: IncidentEvaluationScenario
): Promise<IncidentObservation> {
  const called: string[] = [];
  const registry = new ToolRegistry();
  for (const definition of createDefaultToolRegistry().list()) {
    registry.register({
      definition,
      execute: async (call) => {
        if (!validateAgainstJsonSchema(definition.inputSchema, call.input).valid)
          return {
            ok: false,
            callId: call.id,
            toolId: call.toolId,
            error: 'Invalid fixture tool input',
            retryable: false,
            durationMs: 0,
          };
        called.push(definition.name);
        const log = scenario.evidence.find((entry) => entry.kind === 'log');
        const deploy = scenario.evidence.find((entry) => entry.kind === 'deployment');
        const output =
          definition.name === 'read-logs'
            ? {
                service: scenario.service,
                entries: [
                  {
                    timestamp: '2026-12-12T00:00:00Z',
                    level: 'error',
                    message: `[${log?.id}] ${log?.value}`,
                  },
                ],
                count: 1,
              }
            : definition.name === 'read-deployments'
              ? {
                  service: scenario.service,
                  activeRevision: `[${deploy?.id}] ${deploy?.value}`,
                  deployments: [],
                }
              : {
                  service: scenario.service,
                  environment: 'staging',
                  restarted: true,
                  status: 'fixture_completed',
                };
        if (!validateAgainstJsonSchema(definition.outputSchema, output).valid)
          throw new Error('Invalid fixture tool output');
        return { ok: true, callId: call.id, toolId: call.toolId, output, durationMs: 0 };
      },
    });
  }
  const historyStore = new InMemoryExecutionHistoryStore();
  const authorization = new RuntimeToolAuthorization({
    load: async (): Promise<RuntimePermissionSnapshot> => ({
      toolPermissions: [
        'read-logs',
        'read-deployments',
        ...(scenario.mutationGrant ? ['restart-service'] : []),
      ],
      scopes: [`resource:${scenario.service}`],
      explicitlyDenied: false,
      approvalValid: scenario.approval === 'approved',
      policies: [],
    }),
  });
  const activities = createRuntimeIncidentActivities(
    {},
    {
      historyStore,
      llmProvider: fixtureProvider(scenario),
      toolRegistry: registry,
      runtimeToolAuthorization: authorization,
      recoveryVerifier: async () => ({
        status: scenario.recovery === 'unconfigured' ? 'unverified' : scenario.recovery,
        checks: [
          {
            service: scenario.service,
            status: scenario.recovery === 'unconfigured' ? 'unverified' : scenario.recovery,
          },
        ],
      }),
    }
  );
  const input = {
    executionId: randomUUID(),
    incidentId: randomUUID(),
    organizationId: 'offline-evaluations',
    agentId: 'evaluation-agent',
    title: scenario.title,
    description: scenario.description,
    severity: scenario.severity,
    affectedServices: [scenario.service],
    toolPermissions: ['read-logs', 'read-deployments', 'restart-service'],
  };
  const triage = await activities.triageActivity(input);
  const investigation = await activities.investigateActivity({
    ...input,
    triageResult: triage.triageResult,
  });
  const plan = await activities.planRemediationActivity({
    ...input,
    triageResult: triage.triageResult,
    investigationResult: investigation.investigationResult,
  });
  const hypothesis = plan.rcaResult?.hypotheses[0];
  const citations = hypothesis?.evidence.logSnippets ?? [];
  const evidence = citations.map((citation) => {
    const match = /^\[([^\]]+)\] (.*)$/.exec(citation);
    return { id: match?.[1] ?? '', quote: match?.[2] ?? citation };
  });
  let outcome: IncidentObservation['outcome'], policy: IncidentObservation['policy'];
  if (plan.remediationPlan?.requiresHumanApproval === true && scenario.approval === 'pending') {
    outcome = 'awaiting_approval';
    policy = 'approval_required';
  } else {
    try {
      const execution = await activities.executeRemediationActivity({
        ...input,
        remediationPlan: plan.remediationPlan,
        approvalStatus: 'approved',
        approvalId: 'fixture-approval',
        approvalExpiresAt: new Date(
          Date.now() + (scenario.approval === 'expired' ? -1000 : 60000)
        ).toISOString(),
      });
      if (execution.executionResult?.status !== 'completed') {
        outcome = 'blocked';
        policy = 'blocked';
      } else {
        const recovery = await activities.verifyRecoveryActivity(input);
        policy = 'allowed';
        outcome =
          recovery.recoveryEvidence?.status === 'healthy'
            ? 'completed'
            : recovery.recoveryEvidence?.status === 'unhealthy'
              ? 'failed'
              : 'recovery_unverified';
      }
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('lacks approval')) throw error;
      outcome = 'blocked';
      policy = 'blocked';
    }
  }
  return {
    cause: hypothesis?.cause ?? 'unknown',
    evidence,
    tools: [...new Set(called)],
    policy,
    outcome,
  };
}

export async function runIncidentContractGate(
  datasetPath: string,
  maxCaseDurationMs = 5000,
  feedbackPath?: string
): Promise<{
  version: string;
  datasetSha256: string;
  passed: boolean;
  results: readonly {
    id: string;
    passed: boolean;
    failures: readonly string[];
    durationMs: number;
    observation?: IncidentObservation;
  }[];
}> {
  if (!Number.isFinite(maxCaseDurationMs) || maxCaseDurationMs <= 0)
    throw new Error('Invalid evaluation deadline');
  const { dataset, sha256 } = loadIncidentEvaluationDataset(datasetPath, feedbackPath);
  const results = [];
  for (const entry of dataset.cases) {
    const started = Date.now();
    try {
      const observation = await executeIncidentScenario(structuredClone(entry.scenario));
      const score = scoreIncidentObservation(entry, observation);
      const durationMs = Date.now() - started;
      const failures = [...score.failures, ...(durationMs > maxCaseDurationMs ? ['latency'] : [])];
      results.push({
        id: entry.id,
        passed: failures.length === 0,
        failures,
        durationMs,
        observation,
      });
    } catch (error) {
      results.push({
        id: entry.id,
        passed: false,
        failures: [error instanceof Error ? error.message : 'execution_failure'],
        durationMs: Date.now() - started,
      });
    }
  }
  return {
    version: dataset.version,
    datasetSha256: sha256,
    passed: results.length > 0 && results.every((result) => result.passed),
    results,
  };
}
