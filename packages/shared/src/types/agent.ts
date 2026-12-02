/**
 * @nexus/shared - Agent & Versioning Domain Types
 * Phase 6: Shared TypeScript Types Package
 */

import type {
  AgentCredentialId,
  AgentId,
  AgentVersionId,
  OrganizationId,
  TransitionResult,
  UserId,
} from './common';

export const DEFAULT_AGENT_CREDENTIAL_TTL_SECONDS = 3600;

export type AgentStatus = 'draft' | 'staging' | 'production';

export type ModelProvider = 'ollama' | 'groq' | 'openai';

export interface ModelConfig {
  readonly provider: ModelProvider;
  readonly model: string;
  readonly temperature: number;
  readonly maxTokens: number;
}

export interface Agent {
  readonly id: AgentId;
  readonly organizationId: OrganizationId;
  readonly name: string;
  readonly description: string;
  readonly status: AgentStatus;
  readonly version: number;
  readonly modelConfig: ModelConfig;
  readonly toolPermissions: readonly string[];
  readonly budgetLimit: number;
  readonly createdBy: UserId;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt?: Date | undefined;
}

export interface AgentToolPermission {
  readonly id: string;
  readonly agentId: AgentId;
  readonly organizationId: OrganizationId;
  readonly toolName: string;
  readonly allowed: boolean;
  readonly grantedBy: UserId;
  readonly grantedAt: Date;
}

export interface AgentCredential {
  readonly id: AgentCredentialId;
  readonly agentId: AgentId;
  readonly organizationId: OrganizationId;
  readonly scopes: readonly string[];
  readonly expiresAt: Date;
  readonly revokedAt?: Date | undefined;
  readonly createdBy: UserId;
  readonly createdAt: Date;
}

export interface AgentIdentityContext {
  readonly agentId: AgentId;
  readonly organizationId: OrganizationId;
  readonly credentialId: AgentCredentialId;
  readonly scopes: readonly string[];
  readonly toolPermissions: readonly string[];
}

export type AgentReadinessStatus = 'not_ready' | 'ready_for_staging' | 'production_ready';

export interface AgentEvaluationMetrics {
  readonly passRate?: number | undefined;
  readonly promptInjectionPassed?: boolean | undefined;
  readonly readinessScore?: number | undefined;
}

export interface AgentReadinessScorecard {
  readonly status: AgentReadinessStatus;
  readonly evaluationPassed: boolean;
  readonly promptInjectionPassed: boolean;
  readonly passRate: number;
  readonly readinessScore: number;
  readonly checks: {
    readonly hasModelConfig: boolean;
    readonly hasPositiveBudget: boolean;
    readonly hasEvaluationPass: boolean;
    readonly hasPromptInjectionPass: boolean;
  };
  readonly blockers: readonly string[];
}

export const MIN_EVALUATION_PASS_RATE = 0.85;

/**
 * Compute deterministic production readiness scorecard status from agent configuration and evaluations.
 */
export function computeAgentReadinessScorecard(params: {
  readonly status: AgentStatus;
  readonly budgetLimit: number;
  readonly modelConfig?: ModelConfig | undefined;
  readonly evaluationSummary?: AgentEvaluationMetrics | undefined;
}): AgentReadinessScorecard {
  const passRate = params.evaluationSummary?.passRate ?? 0;
  const promptInjectionPassed = params.evaluationSummary?.promptInjectionPassed ?? false;
  const hasModelConfig =
    params.modelConfig !== undefined && params.modelConfig.model.trim().length > 0;
  const hasPositiveBudget = params.budgetLimit > 0;
  const hasEvaluationPass = passRate >= MIN_EVALUATION_PASS_RATE;

  const blockers: string[] = [];
  if (!hasModelConfig) {
    blockers.push('Valid modelConfig is required');
  }
  if (!hasPositiveBudget) {
    blockers.push('Positive budgetLimit is required');
  }
  if (!hasEvaluationPass) {
    blockers.push(`Evaluation passRate must be at least ${MIN_EVALUATION_PASS_RATE}`);
  }
  if (!promptInjectionPassed) {
    blockers.push('Prompt injection evaluation must pass');
  }

  const evaluationPassed = hasEvaluationPass && promptInjectionPassed;
  const computedScore = Math.round(
    (hasModelConfig ? 20 : 0) +
      (hasPositiveBudget ? 20 : 0) +
      Math.min(Math.max(passRate, 0), 1) * 40 +
      (promptInjectionPassed ? 20 : 0)
  );
  const readinessScore = params.evaluationSummary?.readinessScore ?? computedScore;

  const readinessStatus: AgentReadinessStatus = !evaluationPassed
    ? 'not_ready'
    : params.status === 'production'
      ? 'production_ready'
      : 'ready_for_staging';

  return {
    status: readinessStatus,
    evaluationPassed,
    promptInjectionPassed,
    passRate,
    readinessScore,
    checks: {
      hasModelConfig,
      hasPositiveBudget,
      hasEvaluationPass,
      hasPromptInjectionPass: promptInjectionPassed,
    },
    blockers,
  };
}

export interface AgentVersion {
  readonly id: AgentVersionId;
  readonly agentId: AgentId;
  readonly organizationId: OrganizationId;
  readonly versionNumber: number;
  readonly status: AgentStatus;
  readonly prompt: string;
  readonly modelConfig: ModelConfig;
  readonly toolPermissions: readonly string[];
  readonly budgetLimit: number;
  readonly createdBy: UserId;
  readonly createdAt: Date;
}

export type AgentLifecycleState =
  | { readonly status: 'draft'; readonly editable: true }
  | { readonly status: 'staging'; readonly editable: false; readonly promotedAt: Date }
  | {
      readonly status: 'production';
      readonly editable: false;
      readonly promotedAt: Date;
      readonly approvedBy: UserId;
    };

const VALID_AGENT_TRANSITIONS: Readonly<Record<AgentStatus, readonly AgentStatus[]>> = {
  draft: ['staging'],
  staging: ['draft', 'production'],
  production: ['staging'],
};

export function canTransitionAgentStatus(from: AgentStatus, to: AgentStatus): boolean {
  return VALID_AGENT_TRANSITIONS[from].includes(to);
}

export function transitionAgentStatus(
  current: AgentLifecycleState,
  target: AgentStatus,
  context: { readonly timestamp: Date; readonly approvedBy?: UserId | undefined }
): TransitionResult<AgentLifecycleState> {
  if (!canTransitionAgentStatus(current.status, target)) {
    return {
      ok: false,
      reason: `Invalid agent status transition from "${current.status}" to "${target}".`,
    };
  }

  if (target === 'draft') {
    return { ok: true, state: { status: 'draft', editable: true } };
  }

  if (target === 'staging') {
    return {
      ok: true,
      state: { status: 'staging', editable: false, promotedAt: context.timestamp },
    };
  }

  if (context.approvedBy === undefined) {
    return {
      ok: false,
      reason: 'Promoting an agent to "production" requires an approvedBy UserId.',
    };
  }

  return {
    ok: true,
    state: {
      status: 'production',
      editable: false,
      promotedAt: context.timestamp,
      approvedBy: context.approvedBy,
    },
  };
}
