/**
 * @nexus/agent-runtime - Remediation Planner Module (Phase 24)
 *
 * - Converts RootCauseAnalysisResult hypotheses into structured RemediationPlan
 * - Every step references an approved remediation tool (restart-service, rollback-deployment, scale-resource)
 * - Every step includes a corresponding rollback action & ordered rollbackPlan
 * - Assigns riskLevel and enforces human approval unless auto-approved for low risk
 * - Stores plan as a pending-approval workflow draft and estimates token + infrastructure cost
 * - Invalidates plans if incident state changes during review
 */

import { z } from 'zod';

import {
  type LLMProvider,
  type TokenUsage,
  completeWithTokenTracking,
  createLLMProviderFromEnv,
  maskSensitiveSecrets,
} from '@nexus/ai-core';
import { Observability } from '@nexus/observability';
import {
  BUILTIN_TOOL_IDS,
  type ToolRiskLevel,
  asAgentId,
  asExecutionId,
  asOrganizationId,
  asToolId,
} from '@nexus/shared';

import type { RootCauseAnalysisResult } from './root-cause-analyzer';
import {
  type ExecutionStepRecorder,
  InMemoryExecutionStepRecorder,
  createStepRecordId,
  normalizePositiveModelConfig,
  parseStructuredJson,
} from './utils';

export const REMEDIATION_ACTION_TOOLS = [
  'restart-service',
  'rollback-deployment',
  'scale-resource',
] as const;

export type RemediationActionToolName = (typeof REMEDIATION_ACTION_TOOLS)[number];

export const RemediationRollbackActionSchema = z.object({
  toolName: z.string().trim().min(1),
  toolInput: z.record(z.unknown()),
  description: z.string().trim().min(1),
});

export type RemediationRollbackAction = z.infer<typeof RemediationRollbackActionSchema>;

export const RemediationStepSchema = z.object({
  stepId: z.string().trim().min(1),
  order: z.number().int().positive(),
  toolName: z.enum(REMEDIATION_ACTION_TOOLS),
  toolInput: z.record(z.unknown()),
  description: z.string().trim().min(1),
  estimatedDurationSeconds: z.number().int().positive().max(3600),
  rollbackAction: RemediationRollbackActionSchema,
});

export type RemediationStep = z.infer<typeof RemediationStepSchema>;

const RemediationPlannerLlmSchema = z.object({
  steps: z.array(RemediationStepSchema).min(1),
  rollbackSummary: z.string().trim().min(1),
  declaredRiskLevel: z.enum(['low', 'medium', 'high']).optional(),
});

export interface RemediationCostEstimate {
  readonly tokenCostUsd: number;
  readonly infrastructureCostUsd: number;
  readonly totalEstimatedCostUsd: number;
  readonly currency: 'USD';
}

export interface RemediationRollbackPlan {
  readonly summary: string;
  readonly orderedRollbackSteps: readonly {
    readonly forStepId: string;
    readonly rollbackOrder: number;
    readonly toolName: string;
    readonly toolInput: Readonly<Record<string, unknown>>;
    readonly description: string;
  }[];
}

export interface RemediationWorkflowDraft {
  readonly workflowId: string;
  readonly name: string;
  readonly description: string;
  readonly approvalStatus: 'pending_approval' | 'auto_approved';
  readonly triggers: readonly {
    readonly type: 'manual';
    readonly config: Readonly<Record<string, string>>;
  }[];
  readonly steps: readonly {
    readonly stepId: string;
    readonly agentId: string;
    readonly toolId: string;
    readonly timeout: string;
    readonly dependsOn: readonly string[];
    readonly compensationAction: string;
  }[];
}

export type RemediationPlanStatus = 'pending_approval' | 'auto_approved' | 'invalidated';

export interface RemediationPlan {
  readonly id: string;
  readonly executionId: string;
  readonly incidentId: string;
  readonly organizationId: string;
  readonly agentId: string;
  readonly status: RemediationPlanStatus;
  readonly invalidationReason?: string | undefined;
  readonly steps: readonly RemediationStep[];
  readonly estimatedDurationSeconds: number;
  readonly riskLevel: ToolRiskLevel;
  readonly requiresHumanApproval: boolean;
  readonly autoApproved: boolean;
  readonly rollbackPlan: RemediationRollbackPlan;
  readonly costEstimate: RemediationCostEstimate;
  readonly workflowDraft: RemediationWorkflowDraft;
  readonly incidentStateSnapshot: {
    readonly status: string;
    readonly updatedAt: string;
  };
  readonly tokenUsage: TokenUsage;
  readonly traceSpanId: string;
  readonly createdAt: string;
}

export interface RemediationWorkflowRecorder {
  savePlannedWorkflow(plan: RemediationPlan): Promise<string>;
  getPlannedWorkflow(workflowId: string): Promise<RemediationWorkflowDraft | undefined>;
}

export class InMemoryRemediationWorkflowRecorder implements RemediationWorkflowRecorder {
  private readonly workflows = new Map<string, RemediationWorkflowDraft>();

  async savePlannedWorkflow(plan: RemediationPlan): Promise<string> {
    this.workflows.set(plan.workflowDraft.workflowId, plan.workflowDraft);
    return plan.workflowDraft.workflowId;
  }

  async getPlannedWorkflow(workflowId: string): Promise<RemediationWorkflowDraft | undefined> {
    return this.workflows.get(workflowId);
  }
}

export interface PlanRemediationInput {
  readonly executionId: string;
  readonly incidentId: string;
  readonly organizationId: string;
  readonly agentId: string;
  readonly title: string;
  readonly incidentStatus: string;
  readonly incidentUpdatedAt: string;
  readonly rca: RootCauseAnalysisResult;
  readonly autoApproveLowRisk?: boolean | undefined;
  readonly modelConfig?: {
    readonly provider?: 'ollama' | 'groq' | 'openai' | 'openrouter' | undefined;
    readonly model?: string | undefined;
  };
}

export interface PlanFreshnessResult {
  readonly valid: boolean;
  readonly plan: RemediationPlan;
  readonly reason?: string | undefined;
}

export interface RemediationPlannerDependencies {
  readonly llmProvider?: LLMProvider | undefined;
  readonly observability?: Observability | undefined;
  readonly stepRecorder?: ExecutionStepRecorder | undefined;
  readonly workflowRecorder?: RemediationWorkflowRecorder | undefined;
}

function deriveRiskLevel(
  steps: readonly RemediationStep[],
  declaredRiskLevel?: ToolRiskLevel
): ToolRiskLevel {
  if (
    steps.some(
      (step) => step.toolName === 'rollback-deployment' || step.toolName === 'restart-service'
    )
  ) {
    return 'high';
  }
  if (declaredRiskLevel === 'high') {
    return 'high';
  }
  if (declaredRiskLevel === 'low' && steps.every((step) => step.toolName === 'scale-resource')) {
    return 'low';
  }
  return declaredRiskLevel ?? 'medium';
}

function calculatePlanCostEstimate(
  usage: TokenUsage,
  estimatedDurationSeconds: number,
  stepCount: number
): RemediationCostEstimate {
  const tokenCostUsd = Number(
    ((usage.inputTokens * 0.0005 + usage.outputTokens * 0.0015) / 1000).toFixed(6)
  );
  const infrastructureCostUsd = Number(
    ((estimatedDurationSeconds / 60) * 0.02 + stepCount * 0.01).toFixed(4)
  );
  const totalEstimatedCostUsd = Number((tokenCostUsd + infrastructureCostUsd).toFixed(6));
  return {
    tokenCostUsd,
    infrastructureCostUsd,
    totalEstimatedCostUsd,
    currency: 'USD',
  };
}

function getBuiltinToolIdForStep(toolName: RemediationActionToolName): string {
  return asToolId(BUILTIN_TOOL_IDS[toolName]);
}

export class RemediationPlanner {
  private readonly llmProvider: LLMProvider;
  private readonly observability: Observability;
  private readonly stepRecorder: ExecutionStepRecorder;
  private readonly workflowRecorder: RemediationWorkflowRecorder;

  constructor(deps: RemediationPlannerDependencies = {}) {
    this.llmProvider = deps.llmProvider ?? createLLMProviderFromEnv();
    this.observability = deps.observability ?? new Observability();
    this.stepRecorder = deps.stepRecorder ?? new InMemoryExecutionStepRecorder();
    this.workflowRecorder = deps.workflowRecorder ?? new InMemoryRemediationWorkflowRecorder();
  }

  async createPlan(input: PlanRemediationInput): Promise<RemediationPlan> {
    const startedAt = Date.now();
    const { result, span } = await this.observability.withAgentSpan(
      'agent.remediation_planner',
      {
        agentId: asAgentId(input.agentId),
        executionId: asExecutionId(input.executionId),
        organizationId: asOrganizationId(input.organizationId),
        actorType: 'agent',
      },
      async () => {
        const modelConfig = normalizePositiveModelConfig(input.modelConfig);
        const safeTitle = maskSensitiveSecrets(input.title);
        const hypothesisLines = input.rca.hypotheses
          .map(
            (h, idx) =>
              `${idx + 1}. cause="${h.cause}" confidence=${h.confidence} suggestedRemediation="${h.suggestedRemediation}"`
          )
          .join('\n');

        const prompt = [
          'Convert the root cause hypotheses into an ordered remediation plan with explicit per-step rollback.',
          'Return ONLY JSON matching:',
          '{"steps":[{"stepId":"step-1","order":1,"toolName":"restart-service|rollback-deployment|scale-resource","toolInput":{...},"description":"...","estimatedDurationSeconds":30,"rollbackAction":{"toolName":"...","toolInput":{...},"description":"..."}}],"rollbackSummary":"...","declaredRiskLevel":"low|medium|high"}',
          '',
          `Incident: ${safeTitle} (status=${input.incidentStatus})`,
          `RCA Summary: ${input.rca.humanReadableSummary}`,
          'Ranked Hypotheses:',
          hypothesisLines,
        ].join('\n');

        const completion = await completeWithTokenTracking(this.llmProvider, {
          systemPrompt:
            'You are NEXUS RemediationPlanner. Produce ordered remediation steps using only restart-service, rollback-deployment, or scale-resource, with a mandatory rollbackAction on every step. Return valid JSON only.',
          prompt,
          responseFormat: 'json',
          config: modelConfig,
        });

        const parsed = await parseStructuredJson(
          completion.content,
          RemediationPlannerLlmSchema,
          'RemediationPlanner'
        );

        const sortedSteps = [...parsed.steps].sort((a, b) => a.order - b.order);
        return {
          steps: sortedSteps,
          rollbackSummary: parsed.rollbackSummary,
          declaredRiskLevel: parsed.declaredRiskLevel,
          tokenUsage: completion.usage,
        };
      }
    );

    const estimatedDurationSeconds = result.steps.reduce(
      (sum, step) => sum + step.estimatedDurationSeconds,
      0
    );
    const riskLevel = deriveRiskLevel(result.steps, result.declaredRiskLevel);
    const autoApproved = riskLevel === 'low' && input.autoApproveLowRisk === true;
    const requiresHumanApproval = !autoApproved;
    const status: RemediationPlanStatus = autoApproved ? 'auto_approved' : 'pending_approval';
    const createdAt = new Date().toISOString();
    const planId = createStepRecordId();
    const workflowId = createStepRecordId();

    const orderedRollbackSteps = [...result.steps].reverse().map((step, idx) => ({
      forStepId: step.stepId,
      rollbackOrder: idx + 1,
      toolName: step.rollbackAction.toolName,
      toolInput: step.rollbackAction.toolInput,
      description: step.rollbackAction.description,
    }));

    const costEstimate = calculatePlanCostEstimate(
      result.tokenUsage,
      estimatedDurationSeconds,
      result.steps.length
    );

    const workflowDraft: RemediationWorkflowDraft = {
      workflowId,
      name: `remediation-${input.incidentId.slice(0, 8)}-${planId.slice(0, 8)}`,
      description: `Auto-planned remediation workflow for incident ${input.incidentId}`,
      approvalStatus: status === 'auto_approved' ? 'auto_approved' : 'pending_approval',
      triggers: [
        {
          type: 'manual',
          config: {
            incidentId: input.incidentId,
            remediationPlanId: planId,
            approvalGate: String(requiresHumanApproval),
          },
        },
      ],
      steps: result.steps.map((step, idx) => ({
        stepId: step.stepId,
        agentId: input.agentId,
        toolId: getBuiltinToolIdForStep(step.toolName),
        timeout: `${step.estimatedDurationSeconds}s`,
        dependsOn: idx > 0 ? [result.steps[idx - 1]?.stepId ?? ''] : [],
        compensationAction: step.rollbackAction.toolName,
      })),
    };

    const plan: RemediationPlan = {
      id: planId,
      executionId: input.executionId,
      incidentId: input.incidentId,
      organizationId: input.organizationId,
      agentId: input.agentId,
      status,
      steps: result.steps,
      estimatedDurationSeconds,
      riskLevel,
      requiresHumanApproval,
      autoApproved,
      rollbackPlan: {
        summary: result.rollbackSummary,
        orderedRollbackSteps,
      },
      costEstimate,
      workflowDraft,
      incidentStateSnapshot: {
        status: input.incidentStatus,
        updatedAt: input.incidentUpdatedAt,
      },
      tokenUsage: result.tokenUsage,
      traceSpanId: span.id,
      createdAt,
    };

    await this.workflowRecorder.savePlannedWorkflow(plan);

    await this.stepRecorder.saveStep({
      id: createStepRecordId(),
      executionId: input.executionId,
      organizationId: input.organizationId,
      agentId: input.agentId,
      stepName: 'remediation_plan',
      status: 'completed',
      input: {
        incidentId: input.incidentId,
        topCause: input.rca.topHypothesis.cause,
      },
      output: plan,
      durationMs: Math.max(0, Date.now() - startedAt),
      tokenUsage: result.tokenUsage,
      traceSpanId: span.id,
      recordedAt: createdAt,
    });

    return plan;
  }

  /**
   * Invalidate a RemediationPlan if the underlying incident changed status or updatedAt during human review.
   */
  validatePlanFreshness(params: {
    readonly plan: RemediationPlan;
    readonly currentIncidentStatus: string;
    readonly currentIncidentUpdatedAt: string;
  }): PlanFreshnessResult {
    const { plan, currentIncidentStatus, currentIncidentUpdatedAt } = params;

    if (
      currentIncidentStatus === 'resolved' ||
      currentIncidentStatus === 'closed' ||
      currentIncidentStatus === 'escalated'
    ) {
      const reason = `Incident status transitioned to "${currentIncidentStatus}" during review; remediation plan invalidated`;
      return {
        valid: false,
        reason,
        plan: {
          ...plan,
          status: 'invalidated',
          invalidationReason: reason,
        },
      };
    }

    if (
      currentIncidentStatus !== plan.incidentStateSnapshot.status ||
      currentIncidentUpdatedAt !== plan.incidentStateSnapshot.updatedAt
    ) {
      const reason = `Incident state modified during review (snapshot=${plan.incidentStateSnapshot.status}@${plan.incidentStateSnapshot.updatedAt}, current=${currentIncidentStatus}@${currentIncidentUpdatedAt})`;
      return {
        valid: false,
        reason,
        plan: {
          ...plan,
          status: 'invalidated',
          invalidationReason: reason,
        },
      };
    }

    return { valid: true, plan };
  }
}
