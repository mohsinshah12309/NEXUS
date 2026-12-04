/**
 * @nexus/policy-engine - Permissions, Tenant Isolation & Approval Gates
 * Phase 11: Explicit cross-tenant denial in policy engine
 */

import {
  type ActionRequest,
  type AgentId,
  type OrganizationId,
  type PolicyDecision,
  type Tool,
  getRequiredApprovalsForTool,
} from '@nexus/shared';

export type { ActionRequest, PolicyDecision };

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
}
