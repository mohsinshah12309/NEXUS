import { createHash } from 'node:crypto';
/**
 * @nexus/worker - Durable Temporal Activities with Idempotency, Heartbeats, History & LLM Token Counting
 * Phase 18 & Phase 19: Temporal Activity Registration
 */

import { ApplicationFailure, Context } from '@temporalio/activity';

import {
  AgentTeamBus,
  type AgentTeamMessage,
  type CompensationAlertNotifier,
  type CompensationDeadLetterSink,
  CompensationEngine,
  type CompensationExecutionReport,
  ExecutionAgent,
  type ExecutionAgentResult,
  InvestigationAgent,
  type InvestigationResult,
  type RemediationPlan,
  RemediationPlanner,
  type RootCauseAnalysisResult,
  RootCauseAnalyzer,
  TriageAgent,
  type TriageAgentResult,
} from '@nexus/agent-runtime';
import {
  type LLMProvider,
  type TokenUsage,
  completeWithTokenTracking,
  createLLMProviderFromEnv,
} from '@nexus/ai-core';
import { Observability, extractW3CTraceparentFromHeaders } from '@nexus/observability';
import { Bulkhead } from '@nexus/shared';
import {
  verifyServiceProof,
  type ServiceExecutionScope,
  asAgentId,
  type ModelConfig,
} from '@nexus/shared';
import type { ToolRegistry } from '@nexus/tool-registry';

import { validateAgentHandoffs } from './agent-handoffs';
import { BulkheadLLMProvider, configureBulkheadTools } from './bulkhead';
import { configureCircuitTools } from './circuit-tools';
import { configureSandboxTools } from './container-sandbox';
import {
  type ExecutionHistoryStore,
  InMemoryExecutionHistoryStore,
  createExecutionHistoryStoreFromEnv,
  executeIdempotentActivity,
} from './execution-history';
import { configureKnowledgeTools } from './knowledge-tools';
import { createMeteredProvider, InMemoryUsageLedger } from './llm-usage';
import { configureMcpTools } from './mcp-tools';
import { createOperationalToolRegistry } from './operational-tools';
import {
  createRecoveryVerifier,
  type RecoveryEvidence,
  type RecoveryVerifier,
} from './recovery-verifier';
import { RuntimeToolAuthorization } from './runtime-tool-authorization';

export interface IncidentWorkflowInput {
  readonly serviceProof?: string | undefined;
  readonly approvalId?: string | undefined;
  readonly approvalExpiresAt?: string | undefined;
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
  readonly traceHeaders?: Readonly<Record<string, string>> | undefined;
}

export interface ActivityStageResult {
  readonly handoffMessage?: AgentTeamMessage | undefined;
  readonly recoveryEvidence?: RecoveryEvidence | undefined;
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
  readonly compensationReport?: CompensationExecutionReport | undefined;
}

export interface LLMCompletionActivityInput {
  readonly serviceProof?: string | undefined;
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
  readonly authorizeService?: ((input: ServiceExecutionScope) => void) | undefined;
  readonly observability?: Observability | undefined;
  readonly toolRegistry?: ToolRegistry | undefined;
  readonly runtimeToolAuthorization?: RuntimeToolAuthorization | undefined;
  readonly recoveryVerifier?: RecoveryVerifier | undefined;
  readonly historyStore?: ExecutionHistoryStore | undefined;
  readonly llmProvider?: LLMProvider | undefined;
  readonly triageAgent?: TriageAgent | undefined;
  readonly investigationAgent?: InvestigationAgent | undefined;
  readonly rootCauseAnalyzer?: RootCauseAnalyzer | undefined;
  readonly remediationPlanner?: RemediationPlanner | undefined;
  readonly executionAgent?: ExecutionAgent | undefined;
  readonly compensationEngine?: CompensationEngine | undefined;
  readonly compensationDeadLetterSink?: CompensationDeadLetterSink | undefined;
  readonly compensationAlertNotifier?: CompensationAlertNotifier | undefined;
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
  const observability = deps.observability ?? new Observability();

  async function runStageActivity(
    stage: string,
    input: IncidentWorkflowInput,
    executeStage: (idempotencyKey: string) => Promise<{
      readonly recoveryEvidence?: RecoveryEvidence | undefined;
      readonly summary: string;
      readonly completedAt?: string | undefined;
      readonly tokenUsage?: TokenUsage | undefined;
      readonly triageResult?: TriageAgentResult | undefined;
      readonly investigationResult?: InvestigationResult | undefined;
      readonly rcaResult?: RootCauseAnalysisResult | undefined;
      readonly remediationPlan?: RemediationPlan | undefined;
      readonly executionResult?: ExecutionAgentResult | undefined;
      readonly compensationReport?: CompensationExecutionReport | undefined;
    }>
  ): Promise<ActivityStageResult> {
    deps.authorizeService?.(input);
    validateAgentHandoffs(input, input);
    const idempotencyKey = `${input.executionId}:${stage}`;
    const spanName =
      stage === 'executeRemediation'
        ? 'tool.call'
        : stage === 'verifyRecovery'
          ? 'execution.complete'
          : 'agent.invoke';
    const incomingTraceparent =
      input.traceHeaders !== undefined
        ? extractW3CTraceparentFromHeaders(input.traceHeaders)
        : undefined;

    const { result: outcome } = await observability.withExecutionSpan(
      spanName,
      {
        executionId: input.executionId,
        organizationId: input.organizationId,
        agentId: input.agentId,
        riskLevel: input.severity,
        actorType: 'agent',
        ...(incomingTraceparent !== undefined ? { traceparent: incomingTraceparent } : {}),
      },
      async (span) => {
        let attempt = 1;
        try {
          attempt = Context.current().info.attempt;
        } catch {
          /* Direct local invocations have no Temporal context. */
        }
        span.setAttributes({ 'temporal.activity.attempt': attempt, 'nexus.activity.stage': stage });
        if (attempt > 1) span.addEvent('retry', { attempt });
        return executeIdempotentActivity<Omit<ActivityStageResult, 'reusedCachedResult'>>({
          executionId: input.executionId,
          organizationId: input.organizationId,
          stepName: stage,
          idempotencyKey,
          historyStore,
          ...(stage === 'executeRemediation'
            ? {
                sideEffectInput: {
                  incidentId: input.incidentId,
                  agentId: input.agentId,
                  toolPermissions: input.toolPermissions,
                  remediationPlan: input.remediationPlan,
                  approvalStatus: input.approvalStatus,
                  approvalId: input.approvalId,
                  approvalExpiresAt: input.approvalExpiresAt,
                },
              }
            : {}),
          heartbeatIntervalMs: deps.heartbeatIntervalMs,
          heartbeatFn: deps.heartbeatFn,
          execute: async (emitHeartbeat) => {
            emitHeartbeat({ stage, incidentId: input.incidentId });
            const stageOutcome = await (deps.runtimeToolAuthorization !== undefined
              ? deps.runtimeToolAuthorization.run(
                  input,
                  () => executeStage(idempotencyKey),
                  stage === 'executeRemediation'
                )
              : executeStage(idempotencyKey));
            validateAgentHandoffs(input, stageOutcome);
            const sender = `${input.agentId ?? 'agent'}:${stage}`;
            const messageBus = new AgentTeamBus(input.organizationId, input.executionId, 1, [
              sender,
            ]);
            const handoffMessage = messageBus.mailbox(sender).publish({
              fromAgentId: sender,
              type: 'handoff',
              round: 1,
              subject: `${stage} completed`,
              idempotencyKey,
              payload: {
                stage,
                incidentId: input.incidentId,
                artifactSha256: createHash('sha256')
                  .update(JSON.stringify(stageOutcome))
                  .digest('hex'),
              },
            });
            messageBus.close();
            span.addEvent('agent.handoff', {
              messageId: handoffMessage.id,
              sender,
              correlationId: handoffMessage.correlationId,
            });
            if (stageOutcome.tokenUsage !== undefined) {
              span.setAttributes({
                'tokens.input': stageOutcome.tokenUsage.inputTokens,
                'tokens.output': stageOutcome.tokenUsage.outputTokens,
              });
            }
            if (stageOutcome.compensationReport !== undefined) {
              span.addEvent('compensate', {
                compensatedCount: stageOutcome.compensationReport.compensatedStepIds.length,
              });
            }
            return {
              ...(stageOutcome.tokenUsage !== undefined
                ? { tokenUsage: stageOutcome.tokenUsage }
                : {}),
              result: {
                stage,
                handoffMessage,
                status: 'completed',
                summary: stageOutcome.summary,
                idempotencyKey,
                completedAt: stageOutcome.completedAt ?? new Date().toISOString(),
                ...(stageOutcome.recoveryEvidence !== undefined
                  ? { recoveryEvidence: stageOutcome.recoveryEvidence }
                  : {}),
                ...(stageOutcome.triageResult !== undefined
                  ? { triageResult: stageOutcome.triageResult }
                  : {}),
                ...(stageOutcome.investigationResult !== undefined
                  ? { investigationResult: stageOutcome.investigationResult }
                  : {}),
                ...(stageOutcome.rcaResult !== undefined
                  ? { rcaResult: stageOutcome.rcaResult }
                  : {}),
                ...(stageOutcome.remediationPlan !== undefined
                  ? { remediationPlan: stageOutcome.remediationPlan }
                  : {}),
                ...(stageOutcome.executionResult !== undefined
                  ? { executionResult: stageOutcome.executionResult }
                  : {}),
                ...(stageOutcome.compensationReport !== undefined
                  ? { compensationReport: stageOutcome.compensationReport }
                  : {}),
              },
            };
          },
        });
      }
    );

    validateAgentHandoffs(input, outcome.result);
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
            severity: input.triageResult?.assessment.severityAssessment ?? input.severity,
            suggestedTools: input.triageResult?.assessment.suggestedTools.filter((tool) =>
              (
                input.toolPermissions ?? ['read-logs', 'read-deployments', 'read-runbooks']
              ).includes(tool)
            ),
            affectedServices: input.affectedServices,
          });
          return {
            summary: `Investigated incident "${input.title}" using ${investigationResult.distinctToolsUsed.length} tool(s) across ${investigationResult.iterations} iteration(s)`,
            completedAt: investigationResult.completedAt,
            tokenUsage: investigationResult.tokenUsage,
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
            throw ApplicationFailure.nonRetryable(
              `RootCauseAnalyzer requires prior investigationResult for execution "${input.executionId}"`,
              'NexusInvalidActivityInput'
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

          validateAgentHandoffs(input, {
            investigationResult: investigation,
            triageResult: input.triageResult ?? storedTriageResult,
          });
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

          validateAgentHandoffs(input, { rcaResult });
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
            tokenUsage: {
              inputTokens:
                rcaResult.tokenUsage.inputTokens + (remediationPlan?.tokenUsage.inputTokens ?? 0),
              outputTokens:
                rcaResult.tokenUsage.outputTokens + (remediationPlan?.tokenUsage.outputTokens ?? 0),
              totalTokens:
                rcaResult.tokenUsage.totalTokens + (remediationPlan?.tokenUsage.totalTokens ?? 0),
            },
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
            throw ApplicationFailure.nonRetryable(
              `ExecutionAgent requires a remediationPlan for execution "${input.executionId}"`,
              'NexusInvalidActivityInput'
            );
          }

          validateAgentHandoffs(input, { remediationPlan: plan });
          if (
            plan.status === 'invalidated' ||
            (plan.requiresHumanApproval &&
              (input.approvalStatus !== 'approved' ||
                !Number.isFinite(Date.parse(input.approvalExpiresAt ?? '')) ||
                Date.parse(input.approvalExpiresAt ?? '') <= Date.now()))
          ) {
            throw ApplicationFailure.nonRetryable(
              'Remediation plan is invalidated or lacks approval',
              'NexusPolicyDenied'
            );
          }

          const executionAgent = deps.executionAgent;
          const withPlanContext = <T>(work: () => Promise<T>): Promise<T> =>
            deps.runtimeToolAuthorization !== undefined
              ? deps.runtimeToolAuthorization.run({ ...input, remediationPlan: plan }, work, true)
              : work();
          const executionResult = await withPlanContext(() =>
            executionAgent.executePlan({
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
            })
          );

          let compensationReport: CompensationExecutionReport | undefined;
          if (executionResult.status === 'compensation_required') {
            const engine = deps.compensationEngine ?? new CompensationEngine();
            if (engine.getStack().length === 0) {
              // Push completed steps in execution order so rollback pops strictly LIFO
              const completedInOrder = executionResult.stepRecords.filter(
                (step) => step.status === 'completed'
              );
              for (const completedStep of completedInOrder) {
                engine.pushExecutedStep({
                  executionId: input.executionId,
                  organizationId: input.organizationId,
                  step: completedStep,
                  ...(deps.toolRegistry !== undefined
                    ? {
                        compensate: async (): Promise<unknown> => {
                          const rollback = deps.toolRegistry?.get(
                            completedStep.compensationAction.toolName
                          );
                          if (rollback === undefined)
                            throw new Error('Compensation tool unavailable');
                          const key =
                            input.executionId + ':' + completedStep.stepId + ':compensate';
                          const result = await rollback.execute({
                            id: key,
                            idempotencyKey: key,
                            toolId: rollback.definition.id,
                            agentId: asAgentId(input.agentId ?? 'execution-agent'),
                            input: completedStep.compensationAction.toolInput,
                            requestedAt: new Date(),
                          });
                          if (!result.ok) throw new Error(result.error);
                          return result.output;
                        },
                      }
                    : {}),
                });
              }
            }
            compensationReport = await withPlanContext(() =>
              engine.rollback({
                executionId: input.executionId,
                organizationId: input.organizationId,
                triggeredBy: executionResult.agentIdentity,
                failureReason: executionResult.failureReason ?? 'Remediation step failed',
                deadLetterSink: deps.compensationDeadLetterSink,
                alertNotifier: deps.compensationAlertNotifier,
              })
            );
          }

          return {
            summary: `ExecutionAgent (${executionResult.agentIdentity}) finished with status=${executionResult.status} across ${executionResult.stepRecords.length} step(s)`,
            completedAt: executionResult.completedAt,
            tokenUsage: {
              inputTokens: 0,
              outputTokens: 0,
              totalTokens: 0,
            },
            executionResult,
            ...(compensationReport !== undefined ? { compensationReport } : {}),
          };
        }

        return {
          summary: `Evaluated approved remediation step for incident "${input.incidentId}"`,
        };
      }),

    verifyRecoveryActivity: (input) =>
      runStageActivity('verifyRecovery', input, async () => {
        const recoveryEvidence = await (deps.recoveryVerifier ?? createRecoveryVerifier())(
          input.organizationId,
          input.affectedServices
        );
        return {
          summary: `Recovery health checks: ${recoveryEvidence.status}`,
          recoveryEvidence,
        };
      }),

    llmCompletionActivity: async (
      input: LLMCompletionActivityInput
    ): Promise<LLMCompletionActivityOutput> => {
      deps.authorizeService?.(input);
      const trimmedStep = input.stepName?.trim() ?? '';
      const stepName = trimmedStep.length > 0 ? trimmedStep : 'llmCompletion';
      const trimmedKey = input.idempotencyKey?.trim() ?? '';
      const idempotencyKey =
        trimmedKey.length > 0 ? trimmedKey : `${input.executionId}:${stepName}`;
      const provider = deps.llmProvider ?? createLLMProviderFromEnv();

      const { result: outcome } = await observability.withExecutionSpan(
        'llm.call',
        {
          executionId: input.executionId,
          organizationId: input.organizationId,
          actorType: 'agent',
        },
        async (span) =>
          executeIdempotentActivity<Omit<LLMCompletionActivityOutput, 'reusedCachedResult'>>({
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
              span.setAttributes({
                'tokens.input': response.usage.inputTokens,
                'tokens.output': response.usage.outputTokens,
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
          })
      );

      return {
        ...outcome.result,
        reusedCachedResult: outcome.reusedCachedResult,
      };
    },
  };
}

export function createRuntimeIncidentActivities(
  env: Readonly<Record<string, string | undefined>> = process.env,
  overrides: Partial<IncidentActivitiesDependencies> = {}
): IncidentActivitiesRegistry {
  const historyStore = overrides.historyStore ?? createExecutionHistoryStoreFromEnv(env);
  const circuitObservability = new Observability();
  const bulkhead = new Bulkhead(JSON.parse(env['NEXUS_BULKHEAD_JSON'] ?? '{}') as unknown);
  const ledger = historyStore.usageLedger ?? new InMemoryUsageLedger();
  const meter = (provider: LLMProvider): LLMProvider =>
    new BulkheadLLMProvider(
      createMeteredProvider(
        provider,
        ledger,
        env['LLM_PRICES_JSON'] ?? '[]',
        historyStore.quotaStore
      ),
      bulkhead
    );
  const llmProvider =
    overrides.llmProvider !== undefined
      ? meter(overrides.llmProvider)
      : createLLMProviderFromEnv(env, meter, (provider, state): void => {
          void circuitObservability
            .withExecutionSpan('dependency.circuit.transition', {}, async (span) => {
              span.setAttributes({
                'dependency.kind': 'llm',
                'llm.provider': provider,
                'circuit.state': state.state,
                'circuit.failures': state.failures,
              });
            })
            .catch(() => undefined);
        });

  const runtimeToolAuthorization =
    overrides.runtimeToolAuthorization ??
    new RuntimeToolAuthorization(historyStore.runtimePolicySource);
  const toolRegistry = runtimeToolAuthorization.wrap(
    configureBulkheadTools(
      configureCircuitTools(
        overrides.toolRegistry ??
          configureSandboxTools(
            configureMcpTools(
              configureKnowledgeTools(
                createOperationalToolRegistry(env, () =>
                  runtimeToolAuthorization.currentOrganizationId()
                ),
                historyStore.knowledgeStore,
                () => runtimeToolAuthorization.currentOrganizationId(),
                (tool) => runtimeToolAuthorization.currentRetrievalResources(tool),
                () => runtimeToolAuthorization.currentAgentId()
              ),
              env,
              () => runtimeToolAuthorization.currentOrganizationId()
            ),
            env,
            () => runtimeToolAuthorization.currentOrganizationId()
          ),
        () => runtimeToolAuthorization.currentOrganizationId()
      ),
      bulkhead,
      () => runtimeToolAuthorization.currentOrganizationId()
    )
  );
  const triageAgent = overrides.triageAgent ?? new TriageAgent({ llmProvider, toolRegistry });
  const investigationAgent =
    overrides.investigationAgent ?? new InvestigationAgent({ llmProvider, toolRegistry });
  const rootCauseAnalyzer = overrides.rootCauseAnalyzer ?? new RootCauseAnalyzer({ llmProvider });
  const remediationPlanner =
    overrides.remediationPlanner ?? new RemediationPlanner({ llmProvider });
  const executionAgent = overrides.executionAgent ?? new ExecutionAgent({ toolRegistry });

  return createIncidentActivities({
    ...overrides,
    authorizeService: (input): void => {
      try {
        verifyServiceProof(input, env);
      } catch {
        throw ApplicationFailure.nonRetryable('Service identity denied', 'NexusPolicyDenied');
      }
    },
    runtimeToolAuthorization,
    toolRegistry,
    historyStore,
    recoveryVerifier:
      overrides.recoveryVerifier ?? createRecoveryVerifier(env['RECOVERY_HEALTH_TARGETS_JSON']),
    llmProvider,
    triageAgent,
    investigationAgent,
    rootCauseAnalyzer,
    remediationPlanner,
    executionAgent,
  });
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
