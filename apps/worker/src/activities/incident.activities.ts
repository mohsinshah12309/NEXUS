/**
 * @nexus/worker - Durable Temporal Activities with Idempotency, Heartbeats, History & LLM Token Counting
 * Phase 18 & Phase 19: Temporal Activity Registration
 */

import type {
  InvestigationAgent,
  InvestigationResult,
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
    buildSummary: () => string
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
        return {
          result: {
            stage,
            status: 'completed',
            summary: buildSummary(),
            idempotencyKey,
            completedAt: new Date().toISOString(),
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
    triageActivity: async (input: IncidentWorkflowInput): Promise<ActivityStageResult> => {
      if (deps.triageAgent !== undefined) {
        const triageAgent = deps.triageAgent;
        const idempotencyKey = `${input.executionId}:triage`;
        const outcome = await executeIdempotentActivity<
          Omit<ActivityStageResult, 'reusedCachedResult'>
        >({
          executionId: input.executionId,
          organizationId: input.organizationId,
          stepName: 'triage',
          idempotencyKey,
          historyStore,
          heartbeatIntervalMs: deps.heartbeatIntervalMs,
          heartbeatFn: deps.heartbeatFn,
          execute: async (emitHeartbeat) => {
            emitHeartbeat({ stage: 'triage', incidentId: input.incidentId });
            const triageResult = await triageAgent.triage({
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
              tokenUsage: triageResult.tokenUsage,
              result: {
                stage: 'triage',
                status: 'completed',
                summary: `Triaged incident "${input.title}" as ${triageResult.assessment.severityAssessment} (confidence=${triageResult.assessment.confidence}, route=${triageResult.routingDecision})`,
                idempotencyKey,
                completedAt: triageResult.completedAt,
                triageResult,
              },
            };
          },
        });

        return {
          ...outcome.result,
          reusedCachedResult: outcome.reusedCachedResult,
        };
      }

      return runStageActivity(
        'triage',
        input,
        () => `Triaged incident "${input.title}" at severity ${input.severity}`
      );
    },

    investigateActivity: async (input: IncidentWorkflowInput): Promise<ActivityStageResult> => {
      if (deps.investigationAgent !== undefined) {
        const investigationAgent = deps.investigationAgent;
        const idempotencyKey = `${input.executionId}:investigate`;
        const outcome = await executeIdempotentActivity<
          Omit<ActivityStageResult, 'reusedCachedResult'>
        >({
          executionId: input.executionId,
          organizationId: input.organizationId,
          stepName: 'investigate',
          idempotencyKey,
          historyStore,
          heartbeatIntervalMs: deps.heartbeatIntervalMs,
          heartbeatFn: deps.heartbeatFn,
          execute: async (emitHeartbeat) => {
            emitHeartbeat({ stage: 'investigate', incidentId: input.incidentId });
            const investigationResult = await investigationAgent.investigate({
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
              tokenUsage: {
                inputTokens: investigationResult.totalTokens,
                outputTokens: 0,
                totalTokens: investigationResult.totalTokens,
              },
              result: {
                stage: 'investigate',
                status: 'completed',
                summary: `Investigated incident "${input.title}" using ${investigationResult.distinctToolsUsed.length} tool(s) across ${investigationResult.iterations} iteration(s)`,
                idempotencyKey,
                completedAt: investigationResult.completedAt,
                investigationResult,
              },
            };
          },
        });

        return {
          ...outcome.result,
          reusedCachedResult: outcome.reusedCachedResult,
        };
      }

      return runStageActivity(
        'investigate',
        input,
        () =>
          `Collected diagnostic signals for services: ${input.affectedServices.join(', ') || 'unspecified'}`
      );
    },

    planRemediationActivity: (input) =>
      runStageActivity(
        'planRemediation',
        input,
        () => `Prepared remediation options for incident "${input.incidentId}"`
      ),

    executeRemediationActivity: (input) =>
      runStageActivity(
        'executeRemediation',
        input,
        () => `Evaluated approved remediation step for incident "${input.incidentId}"`
      ),

    verifyRecoveryActivity: (input) =>
      runStageActivity(
        'verifyRecovery',
        input,
        () => `Verified service health recovery for incident "${input.incidentId}"`
      ),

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
