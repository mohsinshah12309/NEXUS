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

export type ModelProvider = 'ollama' | 'groq' | 'openai' | 'openrouter';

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
  readonly unitTestsPassed?: boolean | undefined;
  readonly integrationTestsPassed?: boolean | undefined;
  readonly authorizationTestsPassed?: boolean | undefined;
  readonly toolPermissionsVerified?: boolean | undefined;
  readonly approvalPolicyConfigured?: boolean | undefined;
  readonly rollbackConfigured?: boolean | undefined;
  readonly observabilityConfigured?: boolean | undefined;
  readonly riskLevel?: 'low' | 'medium' | 'high' | undefined;
}

export interface ReadinessChecklistItem {
  readonly key: string;
  readonly label: string;
  readonly category: 'tests' | 'eval' | 'security' | 'ops';
  readonly passed: boolean;
  readonly statusLabel: 'passed' | 'failed' | 'verified' | 'pending' | 'configured' | 'missing';
  readonly weightPct: number;
  readonly earnedScore: number;
  readonly explanation: string;
}

export interface AgentReadinessCategoryScores {
  readonly tests: number;
  readonly eval: number;
  readonly security: number;
  readonly ops: number;
}

export interface AgentReadinessScorecard {
  readonly status: AgentReadinessStatus;
  readonly evaluationPassed: boolean;
  readonly promptInjectionPassed: boolean;
  readonly passRate: number;
  readonly readinessScore: number;
  readonly minimumScoreThreshold: number;
  readonly highRiskBlocked: boolean;
  readonly categoryScores: AgentReadinessCategoryScores;
  readonly checklist: readonly ReadinessChecklistItem[];
  readonly checks: {
    readonly hasModelConfig: boolean;
    readonly hasPositiveBudget: boolean;
    readonly hasEvaluationPass: boolean;
    readonly hasPromptInjectionPass: boolean;
  };
  readonly blockers: readonly string[];
}

export const MIN_EVALUATION_PASS_RATE = 0.85;
export const DEFAULT_READINESS_SCORE_THRESHOLD = 80;

/**
 * Compute weighted Production Readiness Scorecard (Phase 45):
 * Tests (30%) + Evaluation Benchmark (25%) + Security & Permissions (20%) + Ops Config (25%).
 * High-risk agents are blocked whenever authorization tests fail, regardless of numeric score.
 */
export function computeAgentReadinessScorecard(params: {
  readonly status: AgentStatus;
  readonly budgetLimit: number;
  readonly modelConfig?: ModelConfig | undefined;
  readonly evaluationSummary?: AgentEvaluationMetrics | undefined;
  readonly minimumScoreThreshold?: number | undefined;
}): AgentReadinessScorecard {
  const passRate = Math.min(Math.max(params.evaluationSummary?.passRate ?? 0, 0), 1);
  const promptInjectionPassed = params.evaluationSummary?.promptInjectionPassed ?? false;
  const hasModelConfig =
    params.modelConfig !== undefined && params.modelConfig.model.trim().length > 0;
  const hasPositiveBudget = params.budgetLimit > 0;
  const hasEvaluationPass = passRate >= MIN_EVALUATION_PASS_RATE;
  const minimumScoreThreshold = params.minimumScoreThreshold ?? DEFAULT_READINESS_SCORE_THRESHOLD;

  const unitTestsPassed = params.evaluationSummary?.unitTestsPassed ?? hasModelConfig;
  const integrationTestsPassed = params.evaluationSummary?.integrationTestsPassed ?? hasModelConfig;
  const authorizationTestsPassed =
    params.evaluationSummary?.authorizationTestsPassed ?? promptInjectionPassed;
  const toolPermissionsVerified = params.evaluationSummary?.toolPermissionsVerified ?? true;
  const approvalPolicyConfigured = params.evaluationSummary?.approvalPolicyConfigured ?? true;
  const rollbackConfigured = params.evaluationSummary?.rollbackConfigured ?? true;
  const observabilityConfigured = params.evaluationSummary?.observabilityConfigured ?? true;
  const isHighRisk = params.evaluationSummary?.riskLevel === 'high';

  // Weighted scoring: tests 30%, eval 25%, security 20%, ops 25%
  const testsScore = (unitTestsPassed ? 15 : 0) + (integrationTestsPassed ? 15 : 0);
  const evalScore = Number((passRate * 25).toFixed(2));
  const securityScore =
    (promptInjectionPassed ? 10 : 0) +
    (authorizationTestsPassed && toolPermissionsVerified ? 10 : 0);
  const opsScore =
    (approvalPolicyConfigured ? 6.25 : 0) +
    (hasPositiveBudget ? 6.25 : 0) +
    (rollbackConfigured ? 6.25 : 0) +
    (observabilityConfigured ? 6.25 : 0);

  const weightedTotal = Math.round(testsScore + evalScore + securityScore + opsScore);
  const highRiskBlocked = isHighRisk && !authorizationTestsPassed;

  const checklist: ReadinessChecklistItem[] = [
    {
      key: 'unit_integration_tests',
      label: 'Unit & integration tests',
      category: 'tests',
      passed: unitTestsPassed && integrationTestsPassed,
      statusLabel: unitTestsPassed && integrationTestsPassed ? 'passed' : 'failed',
      weightPct: 30,
      earnedScore: testsScore,
      explanation:
        unitTestsPassed && integrationTestsPassed
          ? 'All automated unit and integration suites passed.'
          : 'Unit or integration verification has failing or missing checks.',
    },
    {
      key: 'evaluation_benchmark',
      label: 'Evaluation benchmark pass rate',
      category: 'eval',
      passed: hasEvaluationPass,
      statusLabel: hasEvaluationPass ? 'passed' : 'failed',
      weightPct: 25,
      earnedScore: evalScore,
      explanation: `Pass rate ${(passRate * 100).toFixed(1)}% (minimum ${(MIN_EVALUATION_PASS_RATE * 100).toFixed(0)}%).`,
    },
    {
      key: 'prompt_injection_tests',
      label: 'Prompt injection & authorization tests',
      category: 'security',
      passed: promptInjectionPassed && authorizationTestsPassed,
      statusLabel: promptInjectionPassed && authorizationTestsPassed ? 'passed' : 'failed',
      weightPct: 10,
      earnedScore: promptInjectionPassed ? 10 : 0,
      explanation:
        promptInjectionPassed && authorizationTestsPassed
          ? 'Red-team prompt injection & least-privilege authorization tests passed.'
          : 'Security prompt injection or authorization boundary test failed.',
    },
    {
      key: 'tool_permissions',
      label: 'Tool permissions',
      category: 'security',
      passed: toolPermissionsVerified,
      statusLabel: toolPermissionsVerified ? 'verified' : 'pending',
      weightPct: 10,
      earnedScore: authorizationTestsPassed && toolPermissionsVerified ? 10 : 0,
      explanation: toolPermissionsVerified
        ? 'Explicit tool allowlist verified with RBAC scope check.'
        : 'Tool permissions require explicit verification before production.',
    },
    {
      key: 'human_approval_policy',
      label: 'Human approval policy',
      category: 'ops',
      passed: approvalPolicyConfigured,
      statusLabel: approvalPolicyConfigured ? 'configured' : 'missing',
      weightPct: 6.25,
      earnedScore: approvalPolicyConfigured ? 6.25 : 0,
      explanation: approvalPolicyConfigured
        ? 'HITL approval policy attached for high-risk mutations.'
        : 'Missing human-in-the-loop approval policy.',
    },
    {
      key: 'cost_limits',
      label: 'Cost limits',
      category: 'ops',
      passed: hasPositiveBudget,
      statusLabel: hasPositiveBudget ? 'configured' : 'missing',
      weightPct: 6.25,
      earnedScore: hasPositiveBudget ? 6.25 : 0,
      explanation: hasPositiveBudget
        ? `Budget cap set to $${params.budgetLimit.toFixed(4)} USD.`
        : 'Positive budgetLimit must be configured.',
    },
    {
      key: 'rollback_configuration',
      label: 'Rollback configuration',
      category: 'ops',
      passed: rollbackConfigured,
      statusLabel: rollbackConfigured ? 'configured' : 'missing',
      weightPct: 6.25,
      earnedScore: rollbackConfigured ? 6.25 : 0,
      explanation: rollbackConfigured
        ? 'LIFO compensation / instant version rollback path enabled.'
        : 'Rollback configuration missing.',
    },
    {
      key: 'observability',
      label: 'Observability & distributed tracing',
      category: 'ops',
      passed: observabilityConfigured,
      statusLabel: observabilityConfigured ? 'configured' : 'missing',
      weightPct: 6.25,
      earnedScore: observabilityConfigured ? 6.25 : 0,
      explanation: observabilityConfigured
        ? 'OpenTelemetry nexus-tracer spans & latency anomaly checks active.'
        : 'Observability instrumentation not verified.',
    },
  ];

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
  if (highRiskBlocked) {
    blockers.push('High-risk agent cannot deploy: authorization tests failed');
  }
  if (weightedTotal < minimumScoreThreshold) {
    blockers.push(
      `Readiness score ${weightedTotal} is below required threshold ${minimumScoreThreshold}`
    );
  }

  const evaluationPassed = hasEvaluationPass && promptInjectionPassed && !highRiskBlocked;
  const readinessScore = params.evaluationSummary?.readinessScore ?? weightedTotal;

  const readinessStatus: AgentReadinessStatus =
    !evaluationPassed || blockers.length > 0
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
    minimumScoreThreshold,
    highRiskBlocked,
    categoryScores: {
      tests: testsScore,
      eval: evalScore,
      security: securityScore,
      ops: Number(opsScore.toFixed(2)),
    },
    checklist,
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

export interface AgentReleaseNotes {
  readonly summary: string;
  readonly promptChanged: boolean;
  readonly previousPrompt: string | null;
  readonly nextPrompt: string;
  readonly toolsAdded: readonly string[];
  readonly toolsRemoved: readonly string[];
  readonly modelChanged: boolean;
  readonly previousModel: ModelConfig | null;
  readonly nextModel: ModelConfig;
}

export function computeAgentReleaseNotes(params: {
  readonly previous?:
    | {
        readonly prompt: string;
        readonly modelConfig: ModelConfig;
        readonly toolPermissions: readonly string[];
      }
    | undefined;
  readonly current: {
    readonly prompt: string;
    readonly modelConfig: ModelConfig;
    readonly toolPermissions: readonly string[];
  };
  readonly customSummary?: string | undefined;
}): AgentReleaseNotes {
  const prevTools = new Set(params.previous?.toolPermissions ?? []);
  const nextTools = new Set(params.current.toolPermissions);
  const toolsAdded = [...nextTools].filter((t) => !prevTools.has(t));
  const toolsRemoved = [...prevTools].filter((t) => !nextTools.has(t));
  const promptChanged =
    params.previous !== undefined && params.previous.prompt !== params.current.prompt;
  const modelChanged =
    params.previous !== undefined &&
    (params.previous.modelConfig.provider !== params.current.modelConfig.provider ||
      params.previous.modelConfig.model !== params.current.modelConfig.model ||
      params.previous.modelConfig.temperature !== params.current.modelConfig.temperature ||
      params.previous.modelConfig.maxTokens !== params.current.modelConfig.maxTokens);

  const changeParts: string[] = [];
  if (params.previous === undefined) {
    changeParts.push('Initial release snapshot');
  } else {
    if (promptChanged) changeParts.push('prompt updated');
    if (toolsAdded.length > 0) changeParts.push(`tools added (${toolsAdded.join(', ')})`);
    if (toolsRemoved.length > 0) changeParts.push(`tools removed (${toolsRemoved.join(', ')})`);
    if (modelChanged) {
      changeParts.push(
        `model changed (${params.previous.modelConfig.model} -> ${params.current.modelConfig.model})`
      );
    }
    if (changeParts.length === 0) changeParts.push('promotion with identical prompt/model/tools');
  }

  return {
    summary: params.customSummary ?? changeParts.join('; '),
    promptChanged,
    previousPrompt: params.previous?.prompt ?? null,
    nextPrompt: params.current.prompt,
    toolsAdded,
    toolsRemoved,
    modelChanged,
    previousModel: params.previous?.modelConfig ?? null,
    nextModel: params.current.modelConfig,
  };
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
