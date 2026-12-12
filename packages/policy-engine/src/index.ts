/**
 * @nexus/policy-engine - Permissions, Tenant Isolation & Approval Gates
 * Phase 11: Explicit cross-tenant denial in policy engine
 */

import {
  type ActionRequest,
  type AgentId,
  type OrganizationId,
  type PolicyDecision,
  type PolicyEvaluationResult,
  type PolicyRuleCondition,
  type PolicyRuleDefinition,
  type Tool,
  type ToolRiskLevel,
  getRequiredApprovalsForTool,
} from '@nexus/shared';

export type { ActionRequest, PolicyDecision, PolicyEvaluationResult, PolicyRuleDefinition };

export const BUILTIN_POLICY_RULES: readonly PolicyRuleDefinition[] = [
  {
    id: 'builtin-budget-exceeded-deny',
    name: 'Budget Exceeded Deny',
    description: 'Deny all new executions once monthly organization budget is exhausted.',
    effect: 'deny',
    priority: 1000,
    condition: { budgetExceeded: true },
  },
  {
    id: 'builtin-delete-production-deny',
    name: 'Delete Production Resource Deny',
    description: 'Always deny destructive delete operations targeting production resources.',
    effect: 'deny',
    priority: 950,
    condition: { actionPrefix: 'delete', environment: 'production' },
  },
  {
    id: 'builtin-restart-service-approval',
    name: 'Restart Service Require Approval',
    description: 'Require explicit human approval before restarting services.',
    effect: 'require-approval',
    priority: 500,
    condition: { action: 'restart-service' },
  },
  {
    id: 'builtin-read-logs-allow',
    name: 'Read Logs Always Allow',
    description: 'Always allow read-only log inspection.',
    effect: 'allow',
    priority: 100,
    condition: { action: 'read-logs' },
  },
];

export interface PolicyAsCodeInput {
  readonly request: ActionRequest & {
    readonly environment?: 'staging' | 'production' | undefined;
    readonly isIrreversible?: boolean | undefined;
  };
  readonly context?:
    | (PolicyEvaluationContext & {
        readonly budgetExceeded?: boolean | undefined;
        readonly currentSpendUsd?: number | undefined;
        readonly monthlyLimitUsd?: number | undefined;
        readonly organizationPolicies?: readonly PolicyRuleDefinition[] | undefined;
      })
    | undefined;
}

function matchesPolicyCondition(
  condition: PolicyRuleCondition,
  input: PolicyAsCodeInput,
  budgetExceeded: boolean
): boolean {
  if (condition.budgetExceeded !== undefined && condition.budgetExceeded !== budgetExceeded) {
    return false;
  }
  const normalizedAction = input.request.action.trim().toLowerCase();
  if (
    condition.action !== undefined &&
    normalizedAction !== condition.action.trim().toLowerCase()
  ) {
    return false;
  }
  if (
    condition.actionPrefix !== undefined &&
    !normalizedAction.startsWith(condition.actionPrefix.trim().toLowerCase())
  ) {
    return false;
  }
  if (
    condition.resourceContains !== undefined &&
    !input.request.resource
      .trim()
      .toLowerCase()
      .includes(condition.resourceContains.trim().toLowerCase())
  ) {
    return false;
  }
  const effectiveEnvironment: 'staging' | 'production' | undefined =
    input.request.environment ??
    (input.request.resource.toLowerCase().includes('prod') ? 'production' : undefined);
  if (condition.environment !== undefined && effectiveEnvironment !== condition.environment) {
    return false;
  }
  if (condition.riskLevel !== undefined && input.request.riskLevel !== condition.riskLevel) {
    return false;
  }
  return true;
}

export const AGENT_FORBIDDEN_SCOPES = new Set<string>([
  'admin',
  'settings:write',
  'agents:delete',
  'executions:approve',
]);

export interface AgentToolAccessRequest {
  readonly agentId: AgentId | string;
  readonly organizationId: OrganizationId | string;
  readonly actorAgentId?: AgentId | string | undefined;
  readonly toolName: string;
  readonly toolPermissions: readonly string[];
  readonly inheritedAdminRequested?: boolean | undefined;
}

export interface PolicyEvaluationContext {
  readonly actorOrganizationId?: OrganizationId | string | undefined;
  readonly targetOrganizationId?: OrganizationId | string | undefined;
  readonly isMemberOfTargetOrg?: boolean | undefined;
}

export interface TenantAccessRequest {
  readonly actorOrganizationId: OrganizationId | string;
  readonly targetOrganizationId: OrganizationId | string;
  readonly action: string;
  readonly resource: string;
  readonly isMemberOfTargetOrg?: boolean | undefined;
}

function hasNonEmptyId(value: string | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export class PolicyEngine {
  /**
   * Explicitly enforce multi-tenant isolation. Any cross-organization access or
   * unverified organization membership is denied deterministically.
   */
  evaluateTenantAccess(request: TenantAccessRequest): PolicyDecision {
    if (
      !hasNonEmptyId(request.actorOrganizationId) ||
      !hasNonEmptyId(request.targetOrganizationId)
    ) {
      return {
        allowed: false,
        reason: 'Cross-tenant access denied: missing organization context',
      };
    }

    if (request.actorOrganizationId !== request.targetOrganizationId) {
      return {
        allowed: false,
        reason: `Cross-tenant access denied: organization "${request.actorOrganizationId}" cannot access organization "${request.targetOrganizationId}"`,
      };
    }

    if (request.isMemberOfTargetOrg === false) {
      return {
        allowed: false,
        reason: `Cross-tenant access denied: actor is not a member of organization "${request.targetOrganizationId}"`,
      };
    }

    return {
      allowed: true,
      reason: `Tenant access permitted within organization "${request.targetOrganizationId}"`,
    };
  }

  /**
   * Validate that an agent identity never holds or inherits admin/approval permissions.
   */
  assertValidAgentScopes(scopes: readonly string[]): PolicyDecision {
    for (const scope of scopes) {
      if (AGENT_FORBIDDEN_SCOPES.has(scope.trim().toLowerCase())) {
        return {
          allowed: false,
          reason: `Agent privilege escalation denied: scope "${scope}" is forbidden for agent identities`,
        };
      }
    }

    return { allowed: true };
  }

  /**
   * Enforce least-privilege tool boundaries and anti-impersonation for agent execution.
   */
  evaluateAgentToolAccess(request: AgentToolAccessRequest): PolicyDecision {
    if (!hasNonEmptyId(request.organizationId) || !hasNonEmptyId(request.agentId)) {
      return {
        allowed: false,
        reason: 'Agent identity check failed: missing agentId or organizationId',
      };
    }

    if (request.actorAgentId !== undefined && request.actorAgentId !== request.agentId) {
      return {
        allowed: false,
        reason: `Agent impersonation denied: actor agent "${request.actorAgentId}" cannot act as "${request.agentId}"`,
      };
    }

    if (request.inheritedAdminRequested === true) {
      return {
        allowed: false,
        reason: 'Agent privilege escalation denied: agents cannot inherit admin permissions',
      };
    }

    if (!hasNonEmptyId(request.toolName)) {
      return {
        allowed: false,
        reason: 'Tool access denied: missing tool name',
      };
    }

    if (!request.toolPermissions.includes(request.toolName)) {
      return {
        allowed: false,
        reason: `Tool access denied: tool "${request.toolName}" is outside agent "${request.agentId}" toolPermissions`,
      };
    }

    return {
      allowed: true,
      reason: `Agent "${request.agentId}" permitted to invoke tool "${request.toolName}"`,
    };
  }

  /**
   * Enforce approval requirements for registered tools:
   * - Irreversible tools require double approval (2 independent approvals)
   * - High-risk reversible tools require 1 approval
   * - Low/medium reversible tools are permitted with 0 approvals
   */
  evaluateToolRiskPolicy(input: {
    readonly tool: Pick<Tool, 'name' | 'riskLevel' | 'isIrreversible'>;
    readonly approvalsGranted: number;
  }): PolicyDecision & {
    readonly requiredApprovals: number;
    readonly requiresDoubleApproval: boolean;
  } {
    const requiredApprovals = getRequiredApprovalsForTool(input.tool);
    const requiresDoubleApproval = input.tool.isIrreversible;

    if (input.approvalsGranted < requiredApprovals) {
      const approvalLabel = requiresDoubleApproval
        ? `double approval (${requiredApprovals} independent approvals)`
        : `${requiredApprovals} approval`;
      return {
        allowed: false,
        requiresApproval: true,
        requiredApprovals,
        requiresDoubleApproval,
        reason: `Tool "${input.tool.name}" (risk=${input.tool.riskLevel}, irreversible=${String(input.tool.isIrreversible)}) requires ${approvalLabel}; only ${input.approvalsGranted} granted`,
      };
    }

    return {
      allowed: true,
      requiredApprovals,
      requiresDoubleApproval,
      reason:
        requiredApprovals === 0
          ? `Tool "${input.tool.name}" approved automatically`
          : `Tool "${input.tool.name}" satisfies ${requiredApprovals} required approval(s)`,
    };
  }

  evaluate(request: ActionRequest | string, context?: PolicyEvaluationContext): PolicyDecision {
    if (typeof request === 'string') {
      return {
        allowed: false,
        reason: 'Policy not configured',
      };
    }

    if (!hasNonEmptyId(request.organizationId)) {
      return {
        allowed: false,
        reason: 'Cross-tenant access denied: action request missing organizationId',
      };
    }

    if (context?.actorOrganizationId !== undefined) {
      const tenantCheck = this.evaluateTenantAccess({
        actorOrganizationId: context.actorOrganizationId,
        targetOrganizationId: request.organizationId,
        action: request.action,
        resource: request.resource,
        isMemberOfTargetOrg: context.isMemberOfTargetOrg,
      });
      if (!tenantCheck.allowed) {
        return tenantCheck;
      }
    }

    if (
      context?.targetOrganizationId !== undefined &&
      context.targetOrganizationId !== request.organizationId
    ) {
      return {
        allowed: false,
        reason: `Cross-tenant access denied: target organization "${context.targetOrganizationId}" does not match resource organization "${request.organizationId}"`,
      };
    }

    if (context?.isMemberOfTargetOrg === false) {
      return {
        allowed: false,
        reason: `Cross-tenant access denied: actor is not a member of organization "${request.organizationId}"`,
      };
    }

    return {
      allowed: false,
      reason: 'Policy not configured',
    };
  }

  /**
   * Deterministic (< 50ms, zero-LLM) Policy-as-Code evaluation combining built-in guardrails
   * (cross-tenant, budget exceeded, delete prod, restart approval, read-logs allow) with org policies.
   */
  evaluatePolicyAsCode(input: PolicyAsCodeInput): PolicyEvaluationResult {
    const startedNs = performance.now();
    const elapsedMs = (): number =>
      Number(Math.max(0.01, performance.now() - startedNs).toFixed(3));

    if (!hasNonEmptyId(input.request.organizationId)) {
      return {
        allowed: false,
        requiresApproval: false,
        reason: 'Cross-tenant access denied: action request missing organizationId',
        matchedPolicyId: 'builtin-cross-tenant-deny',
        evaluationDurationMs: elapsedMs(),
      };
    }

    if (input.context?.actorOrganizationId !== undefined) {
      const tenantCheck = this.evaluateTenantAccess({
        actorOrganizationId: input.context.actorOrganizationId,
        targetOrganizationId: input.request.organizationId,
        action: input.request.action,
        resource: input.request.resource,
        isMemberOfTargetOrg: input.context.isMemberOfTargetOrg,
      });
      if (!tenantCheck.allowed) {
        return {
          allowed: false,
          requiresApproval: false,
          reason: tenantCheck.reason ?? 'Cross-tenant access denied',
          matchedPolicyId: 'builtin-cross-tenant-deny',
          evaluationDurationMs: elapsedMs(),
        };
      }
    }

    const budgetExceeded =
      input.context?.budgetExceeded === true ||
      (input.context?.monthlyLimitUsd !== undefined &&
        input.context.currentSpendUsd !== undefined &&
        input.context.currentSpendUsd >= input.context.monthlyLimitUsd);

    const candidateRules = [
      ...BUILTIN_POLICY_RULES,
      ...(input.context?.organizationPolicies ?? []),
    ].sort((a, b) => b.priority - a.priority);

    const matchedRules = candidateRules.filter((rule) =>
      matchesPolicyCondition(rule.condition, input, budgetExceeded)
    );

    const denyMatch = matchedRules.find((rule) => rule.effect === 'deny');
    if (denyMatch !== undefined) {
      return {
        allowed: false,
        requiresApproval: false,
        reason: `Denied by policy "${denyMatch.name}": ${denyMatch.description}`,
        matchedPolicyId: denyMatch.id,
        evaluationDurationMs: elapsedMs(),
      };
    }

    if (input.request.isIrreversible === true) {
      return {
        allowed: false,
        requiresApproval: true,
        reason: 'Irreversible action requires double human approval by policy',
        matchedPolicyId: 'builtin-irreversible-approval',
        evaluationDurationMs: elapsedMs(),
      };
    }

    const approvalMatch = matchedRules.find((rule) => rule.effect === 'require-approval');
    if (approvalMatch !== undefined) {
      return {
        allowed: false,
        requiresApproval: true,
        reason: `Approval required by policy "${approvalMatch.name}": ${approvalMatch.description}`,
        matchedPolicyId: approvalMatch.id,
        evaluationDurationMs: elapsedMs(),
      };
    }

    const allowMatch = matchedRules.find((rule) => rule.effect === 'allow');
    if (allowMatch !== undefined) {
      return {
        allowed: true,
        requiresApproval: false,
        reason: `Allowed by policy "${allowMatch.name}": ${allowMatch.description}`,
        matchedPolicyId: allowMatch.id,
        evaluationDurationMs: elapsedMs(),
      };
    }

    if ((input.request.riskLevel as ToolRiskLevel) === 'high') {
      return {
        allowed: false,
        requiresApproval: true,
        reason: 'High-risk action requires explicit human approval',
        matchedPolicyId: 'builtin-high-risk-default-approval',
        evaluationDurationMs: elapsedMs(),
      };
    }

    return {
      allowed: false,
      requiresApproval: false,
      reason: `No allow policy configured for action "${input.request.action}"`,
      matchedPolicyId: 'builtin-default-deny',
      evaluationDurationMs: elapsedMs(),
    };
  }
}

export interface ResourceAccessAttributes {
  actorOrganizationId: string;
  resourceOrganizationId: string;
  action: string;
  knownActions: readonly string[];
  resource: string;
  incidentResources: readonly string[];
  scopes: readonly string[];
  environment?: unknown;
}
/** Exact identifiers only: no case folding, prefix matching or implicit tenant inheritance. */
export function authorizeResourceAccess(input: ResourceAccessAttributes): {
  allowed: boolean;
  reason: string;
} {
  if (
    input.actorOrganizationId.length === 0 ||
    input.actorOrganizationId !== input.resourceOrganizationId
  )
    return { allowed: false, reason: 'RESOURCE_TENANT_MISMATCH' };
  if (!input.knownActions.includes(input.action))
    return { allowed: false, reason: 'UNKNOWN_ACTION' };
  if (
    input.environment !== undefined &&
    !['production', 'staging'].includes(String(input.environment))
  )
    return { allowed: false, reason: 'UNKNOWN_ENVIRONMENT' };
  if (input.resource.length === 0 || !input.incidentResources.includes(input.resource))
    return { allowed: false, reason: 'RESOURCE_OUTSIDE_INCIDENT' };
  if (!input.scopes.includes('resource:*') && !input.scopes.includes(`resource:${input.resource}`))
    return { allowed: false, reason: 'RESOURCE_SCOPE_DENIED' };
  return { allowed: true, reason: 'RESOURCE_ACCESS_ALLOWED' };
}
