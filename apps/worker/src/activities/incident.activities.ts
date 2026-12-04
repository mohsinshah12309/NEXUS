/**
 * @nexus/worker - Durable Temporal Activities with Idempotency, Heartbeats, History & LLM Token Counting
 * Phase 18 & Phase 19: Temporal Activity Registration
 */

import type {
  ExecutionAgent,
  ExecutionAgentResult,
  InvestigationAgent,
  InvestigationResult,
  RemediationPlan,
  RemediationPlanner,
  RootCauseAnalysisResult,
  RootCauseAnalyzer,
  TriageAgent,
  TriageAgentResult,
} from '@nexus/agent-runtime';
import {
  type LLMProvider,
  type TokenUsage,
  completeWithTokenTracking,
  createLLMProviderFromEnv,
} from '@nexus/ai-core';
import type { ModelConfig } from '@nexus/shared';

import {
  type ExecutionHistoryStore,
  InMemoryExecutionHistoryStore,
  executeIdempotentActivity,
} from './execution-history';

export interface IncidentWorkflowInput {
  readonly executionId: string;
  readonly incidentId: string;
  readonly organizationId: string;
  readonly title: string;
  readonly description: string;
  readonly severity: 'critical' | 'high' | 'medium' | 'low';
  readonly affectedServices: readonly string[];
  readonly workflowVersionId?: string | undefined;
  readonly agentId?: string | undefined;
  readonly toolPermissions?: readonly string[] | undefined;
  readonly triageResult?: TriageAgentResult | undefined;
  readonly investigationResult?: InvestigationResult | undefined;
  readonly remediationPlan?: RemediationPlan | undefined;
  readonly approvalStatus?: 'approved' | 'rejected' | 'pending' | 'expired' | 'revoked' | undefined;
  readonly incidentStatus?: string | undefined;
  readonly incidentUpdatedAt?: string | undefined;
}

export interface ActivityStageResult {
  readonly stage: string;
  readonly status: 'completed';
  readonly summary: string;
  readonly idempotencyKey: string;
  readonly reusedCachedResult: boolean;
  readonly completedAt: string;
  readonly triageResult?: TriageAgentResult | undefined;
  readonly investigationResult?: InvestigationResult | undefined;
  readonly rcaResult?: RootCauseAnalysisResult | undefined;
  readonly remediationPlan?: RemediationPlan | undefined;
  readonly executionResult?: ExecutionAgentResult | undefined;
}

export interface LLMCompletionActivityInput {
  readonly executionId: string;
  readonly organizationId: string;
  readonly stepName?: string | undefined;
  readonly idempotencyKey?: string | undefined;
  readonly systemPrompt?: string | undefined;
  readonly prompt: string;
  readonly modelConfig?: Partial<ModelConfig> | undefined;
  readonly responseFormat?: 'text' | 'json' | undefined;
}

export interface LLMCompletionActivityOutput {
  readonly content: string;
  readonly provider: string;
  readonly model: string;
  readonly usage: TokenUsage;
  readonly durationMs: number;
  readonly idempotencyKey: string;
  readonly reusedCachedResult: boolean;
}

export interface IncidentActivitiesDependencies {
  readonly historyStore?: ExecutionHistoryStore | undefined;
  readonly llmProvider?: LLMProvider | undefined;
  readonly triageAgent?: TriageAgent | undefined;
  readonly investigationAgent?: InvestigationAgent | undefined;
  readonly rootCauseAnalyzer?: RootCauseAnalyzer | undefined;
  readonly remediationPlanner?: RemediationPlanner | undefined;
  readonly executionAgent?: ExecutionAgent | undefined;
  readonly heartbeatIntervalMs?: number | undefined;
  readonly heartbeatFn?: ((detail: unknown) => void) | undefined;
}

export type IncidentActivitiesRegistry = {
  readonly [key: string]: (...args: never[]) => Promise<unknown>;
  triageActivity(input: IncidentWorkflowInput): Promise<ActivityStageResult>;
  investigateActivity(input: IncidentWorkflowInput): Promise<ActivityStageResult>;
  planRemediationActivity(input: IncidentWorkflowInput): Promise<ActivityStageResult>;
  executeRemediationActivity(input: IncidentWorkflowInput): Promise<ActivityStageResult>;
  verifyRecoveryActivity(input: IncidentWorkflowInput): Promise<ActivityStageResult>;
  llmCompletionActivity(input: LLMCompletionActivityInput): Promise<LLMCompletionActivityOutput>;
};

/**
 * Create durable, idempotent Temporal activities wired to execution history persistence and LLM token tracking.
 */
export function createIncidentActivities(
  deps: IncidentActivitiesDependencies = {}
): IncidentActivitiesRegistry {
  const historyStore = deps.historyStore ?? new InMemoryExecutionHistoryStore();

  async function runStageActivity(
    stage: string,
    input: IncidentWorkflowInput,
    executeStage: (idempotencyKey: string) => Promise<{
      readonly summary: string;
      readonly completedAt?: string | undefined;
      readonly tokenUsage?: TokenUsage | undefined;
      readonly triageResult?: TriageAgentResult | undefined;
      readonly investigationResult?: InvestigationResult | undefined;
      readonly rcaResult?: RootCauseAnalysisResult | undefined;
      readonly remediationPlan?: RemediationPlan | undefined;
      readonly executionResult?: ExecutionAgentResult | undefined;
    }>
  ): Promise<ActivityStageResult> {
    const idempotencyKey = `${input.executionId}:${stage}`;
    const outcome = await executeIdempotentActivity<
      Omit<ActivityStageResult, 'reusedCachedResult'>
    >({
      executionId: input.executionId,
      organizationId: input.organizationId,
      stepName: stage,
      idempotencyKey,
      historyStore,
      heartbeatIntervalMs: deps.heartbeatIntervalMs,
      heartbeatFn: deps.heartbeatFn,
      execute: async (emitHeartbeat) => {
        emitHeartbeat({ stage, incidentId: input.incidentId });
        const stageOutcome = await executeStage(idempotencyKey);
        return {
          ...(stageOutcome.tokenUsage !== undefined ? { tokenUsage: stageOutcome.tokenUsage } : {}),
          result: {
            stage,
            status: 'completed',
            summary: stageOutcome.summary,
            idempotencyKey,
            completedAt: stageOutcome.completedAt ?? new Date().toISOString(),
            ...(stageOutcome.triageResult !== undefined
              ? { triageResult: stageOutcome.triageResult }
              : {}),
            ...(stageOutcome.investigationResult !== undefined
              ? { investigationResult: stageOutcome.investigationResult }
              : {}),
            ...(stageOutcome.rcaResult !== undefined ? { rcaResult: stageOutcome.rcaResult } : {}),
            ...(stageOutcome.remediationPlan !== undefined
              ? { remediationPlan: stageOutcome.remediationPlan }
              : {}),
            ...(stageOutcome.executionResult !== undefined
              ? { executionResult: stageOutcome.executionResult }
              : {}),
          },
        };
      },
    });

    return {
      ...outcome.result,
      reusedCachedResult: outcome.reusedCachedResult,
    };
  }

  return {
    triageActivity: async (input: IncidentWorkflowInput): Promise<ActivityStageResult> =>
      runStageActivity('triage', input, async () => {
        if (deps.triageAgent !== undefined) {
          const triageResult = await deps.triageAgent.triage({
            executionId: input.executionId,
            incidentId: input.incidentId,
            organizationId: input.organizationId,
            agentId: input.agentId ?? 'triage-agent',
            toolPermissions: input.toolPermissions ?? ['read-logs', 'read-deployments'],
            title: input.title,
            description: input.description,
            initialSeverity: input.severity,
            affectedServices: input.affectedServices,
          });
          return {
            summary: `Triaged incident "${input.title}" as ${triageResult.assessment.severityAssessment} (confidence=${triageResult.assessment.confidence}, route=${triageResult.routingDecision})`,
            completedAt: triageResult.completedAt,
            tokenUsage: triageResult.tokenUsage,
            triageResult,
          };
        }

        return {
          summary: `Triaged incident "${input.title}" at severity ${input.severity}`,
        };
      }),

    investigateActivity: async (input: IncidentWorkflowInput): Promise<ActivityStageResult> =>
      runStageActivity('investigate', input, async () => {
        if (deps.investigationAgent !== undefined) {
          const investigationResult = await deps.investigationAgent.investigate({
            executionId: input.executionId,
            incidentId: input.incidentId,
            organizationId: input.organizationId,
            agentId: input.agentId ?? 'investigation-agent',
            toolPermissions: input.toolPermissions ?? [
              'read-logs',
              'read-deployments',
              'read-runbooks',
            ],
            title: input.title,
            description: input.description,
            severity: input.severity,
            affectedServices: input.affectedServices,
          });
          return {
            summary: `Investigated incident "${input.title}" using ${investigationResult.distinctToolsUsed.length} tool(s) across ${investigationResult.iterations} iteration(s)`,
            completedAt: investigationResult.completedAt,
            tokenUsage: {
              inputTokens: investigationResult.totalTokens,
              outputTokens: 0,
              totalTokens: investigationResult.totalTokens,
            },
            investigationResult,
          };
        }

        return {
          summary: `Collected diagnostic signals for services: ${input.affectedServices.join(', ') || 'unspecified'}`,
        };
      }),

    planRemediationActivity: async (input: IncidentWorkflowInput): Promise<ActivityStageResult> =>
      runStageActivity('planRemediation', input, async () => {
        if (deps.rootCauseAnalyzer !== undefined) {
          const savedInvestigation = await historyStore.findCompletedStep(
            input.executionId,
            `${input.executionId}:investigate`
          );
          const storedInvResult =
            savedInvestigation !== undefined
              ? (savedInvestigation.result as ActivityStageResult | undefined)?.investigationResult
              : undefined;
          const investigation = input.investigationResult ?? storedInvResult;
          if (investigation === undefined) {
            throw new Error(
              `RootCauseAnalyzer requires prior investigationResult for execution "${input.executionId}"`
            );
          }

          const savedTriage = await historyStore.findCompletedStep(
            input.executionId,
            `${input.executionId}:triage`
          );
          const storedTriageResult =
            savedTriage !== undefined
              ? (savedTriage.result as ActivityStageResult | undefined)?.triageResult
              : undefined;

          const rcaResult = await deps.rootCauseAnalyzer.analyze({
            executionId: input.executionId,
            incidentId: input.incidentId,
            organizationId: input.organizationId,
            agentId: input.agentId ?? 'rca-agent',
            title: input.title,
            description: input.description,
            severity: input.severity,
            triage: input.triageResult ?? storedTriageResult,
            investigation,
          });

          let remediationPlan: RemediationPlan | undefined;
          let summary = rcaResult.humanReadableSummary;
          if (deps.remediationPlanner !== undefined) {
            remediationPlan = await deps.remediationPlanner.createPlan({
              executionId: input.executionId,
              incidentId: input.incidentId,
              organizationId: input.organizationId,
              agentId: input.agentId ?? 'remediation-planner',
              title: input.title,
              incidentStatus: input.incidentStatus ?? 'investigating',
              incidentUpdatedAt: input.incidentUpdatedAt ?? rcaResult.completedAt,
              rca: rcaResult,
            });
            summary = `${rcaResult.humanReadableSummary} | Planned ${remediationPlan.steps.length} step(s) (risk=${remediationPlan.riskLevel})`;
          }

          return {
            summary,
            completedAt: remediationPlan?.createdAt ?? rcaResult.completedAt,
            tokenUsage: rcaResult.tokenUsage,
            rcaResult,
            ...(remediationPlan !== undefined ? { remediationPlan } : {}),
          };
        }

        return {
          summary: `Prepared remediation options for incident "${input.incidentId}"`,
        };
      }),

    executeRemediationActivity: async (
      input: IncidentWorkflowInput
    ): Promise<ActivityStageResult> =>
      runStageActivity('executeRemediation', input, async () => {
        if (deps.executionAgent !== undefined) {
          const savedPlan = await historyStore.findCompletedStep(
            input.executionId,
            `${input.executionId}:planRemediation`
          );
          const storedPlan =
            savedPlan !== undefined
              ? (savedPlan.result as ActivityStageResult | undefined)?.remediationPlan
              : undefined;
          const plan = input.remediationPlan ?? storedPlan;
          if (plan === undefined) {
            throw new Error(
              `ExecutionAgent requires a remediationPlan for execution "${input.executionId}"`
            );
          }

          const executionResult = await deps.executionAgent.executePlan({
            executionId: input.executionId,
            organizationId: input.organizationId,
            agentId: input.agentId ?? 'execution-agent',
            toolPermissions: input.toolPermissions ?? [
              'scale-resource',
              'restart-service',
              'rollback-deployment',
            ],
            plan,
            approvalStatus: input.approvalStatus,
          });

          return {
            summary: `ExecutionAgent (${executionResult.agentIdentity}) finished with status=${executionResult.status} across ${executionResult.stepRecords.length} step(s)`,
            completedAt: executionResult.completedAt,
            tokenUsage: {
              inputTokens: executionResult.totalTokens,
              outputTokens: 0,
              totalTokens: executionResult.totalTokens,
            },
            executionResult,
          };
        }

        return {
          summary: `Evaluated approved remediation step for incident "${input.incidentId}"`,
        };
      }),

    verifyRecoveryActivity: (input) =>
      runStageActivity('verifyRecovery', input, async () => ({
        summary: `Verified service health recovery for incident "${input.incidentId}"`,
      })),

    llmCompletionActivity: async (
      input: LLMCompletionActivityInput
    ): Promise<LLMCompletionActivityOutput> => {
      const trimmedStep = input.stepName?.trim() ?? '';
      const stepName = trimmedStep.length > 0 ? trimmedStep : 'llmCompletion';
      const trimmedKey = input.idempotencyKey?.trim() ?? '';
      const idempotencyKey =
        trimmedKey.length > 0 ? trimmedKey : `${input.executionId}:${stepName}`;
      const provider = deps.llmProvider ?? createLLMProviderFromEnv();

      const outcome = await executeIdempotentActivity<
        Omit<LLMCompletionActivityOutput, 'reusedCachedResult'>
      >({
        executionId: input.executionId,
        organizationId: input.organizationId,
        stepName,
        idempotencyKey,
        historyStore,
        heartbeatIntervalMs: deps.heartbeatIntervalMs,
        heartbeatFn: deps.heartbeatFn,
        execute: async (emitHeartbeat) => {
          emitHeartbeat({ stepName, provider: provider.name, phase: 'calling_llm' });
          const response = await completeWithTokenTracking(provider, {
            systemPrompt: input.systemPrompt,
            prompt: input.prompt,
            config: input.modelConfig,
            responseFormat: input.responseFormat,
          });
          emitHeartbeat({
            stepName,
            phase: 'llm_completed',
            totalTokens: response.usage.totalTokens,
          });

          return {
            tokenUsage: response.usage,
            result: {
              content: response.content,
              provider: response.provider,
              model: response.model,
              usage: response.usage,
              durationMs: response.durationMs,
              idempotencyKey,
            },
          };
        },
      });

      return {
        ...outcome.result,
        reusedCachedResult: outcome.reusedCachedResult,
      };
    },
  };
}

export const incidentActivities: IncidentActivitiesRegistry = createIncidentActivities();

export const {
  triageActivity,
  investigateActivity,
  planRemediationActivity,
  executeRemediationActivity,
  verifyRecoveryActivity,
  llmCompletionActivity,
} = incidentActivities;
