import { describe, expect, it } from 'vitest';

import { asAgentId, asOrganizationId } from '@nexus/shared';

import { PolicyEngine } from './index';

describe('@nexus/policy-engine cross-tenant isolation', () => {
  const engine = new PolicyEngine();
  const orgA = asOrganizationId('11111111-1111-4111-8111-111111111111');
  const orgB = asOrganizationId('22222222-2222-4222-8222-222222222222');
  const agentA = asAgentId('33333333-3333-4333-8333-333333333333');

  it('should explicitly deny cross-tenant access in evaluateTenantAccess', () => {
    const crossTenant = engine.evaluateTenantAccess({
      actorOrganizationId: orgA,
      targetOrganizationId: orgB,
      action: 'GET',
      resource: `/api/v1/organizations/${orgB}`,
    });
    expect(crossTenant.allowed).toBe(false);
    if (!crossTenant.allowed) {
      expect(crossTenant.reason).toContain('Cross-tenant access denied');
    }

    const nonMember = engine.evaluateTenantAccess({
      actorOrganizationId: orgA,
      targetOrganizationId: orgA,
      action: 'GET',
      resource: `/api/v1/organizations/${orgA}`,
      isMemberOfTargetOrg: false,
    });
    expect(nonMember.allowed).toBe(false);

    const sameTenant = engine.evaluateTenantAccess({
      actorOrganizationId: orgA,
      targetOrganizationId: orgA,
      action: 'GET',
      resource: `/api/v1/organizations/${orgA}`,
      isMemberOfTargetOrg: true,
    });
    expect(sameTenant.allowed).toBe(true);
  });

  it('should deny cross-tenant ActionRequest before action policy lookup', () => {
    const decision = engine.evaluate(
      {
        agentId: agentA,
        organizationId: orgB,
        action: 'read-logs',
        resource: 'logs',
        riskLevel: 'low',
      },
      {
        actorOrganizationId: orgA,
      }
    );

    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.reason).toContain('Cross-tenant access denied');
    }
  });

  it('should enforce least-privilege tool boundaries, reject impersonation, and reject admin scopes for agents', () => {
    const allowed = engine.evaluateAgentToolAccess({
      agentId: agentA,
      organizationId: orgA,
      actorAgentId: agentA,
      toolName: 'read-logs',
      toolPermissions: ['read-logs', 'read-runbooks'],
    });
    expect(allowed.allowed).toBe(true);

    const outsideTool = engine.evaluateAgentToolAccess({
      agentId: agentA,
      organizationId: orgA,
      actorAgentId: agentA,
      toolName: 'restart-service',
      toolPermissions: ['read-logs'],
    });
    expect(outsideTool.allowed).toBe(false);

    const impersonation = engine.evaluateAgentToolAccess({
      agentId: agentA,
      organizationId: orgA,
      actorAgentId: '44444444-4444-4444-8444-444444444444',
      toolName: 'read-logs',
      toolPermissions: ['read-logs'],
    });
    expect(impersonation.allowed).toBe(false);
    if (!impersonation.allowed) {
      expect(impersonation.reason).toContain('impersonation');
    }

    expect(engine.assertValidAgentScopes(['executions:write', 'executions:read']).allowed).toBe(
      true
    );
    expect(engine.assertValidAgentScopes(['admin']).allowed).toBe(false);
    expect(engine.assertValidAgentScopes(['settings:write']).allowed).toBe(false);
    expect(engine.assertValidAgentScopes(['executions:approve']).allowed).toBe(false);
  });

  it('requires double approval for irreversible tools and single approval for high-risk reversible tools', () => {
    const low = engine.evaluateToolRiskPolicy({
      tool: { name: 'read-logs', riskLevel: 'low', isIrreversible: false },
      approvalsGranted: 0,
    });
    expect(low.allowed).toBe(true);
    expect(low.requiredApprovals).toBe(0);

    const highDenied = engine.evaluateToolRiskPolicy({
      tool: { name: 'restart-service', riskLevel: 'high', isIrreversible: false },
      approvalsGranted: 0,
    });
    expect(highDenied.allowed).toBe(false);
    expect(highDenied.requiredApprovals).toBe(1);

    const highAllowed = engine.evaluateToolRiskPolicy({
      tool: { name: 'restart-service', riskLevel: 'high', isIrreversible: false },
      approvalsGranted: 1,
    });
    expect(highAllowed.allowed).toBe(true);

    const irrevOneApproval = engine.evaluateToolRiskPolicy({
      tool: { name: 'delete-cluster', riskLevel: 'high', isIrreversible: true },
      approvalsGranted: 1,
    });
    expect(irrevOneApproval.allowed).toBe(false);
    expect(irrevOneApproval.requiresDoubleApproval).toBe(true);
    expect(irrevOneApproval.requiredApprovals).toBe(2);

    const irrevTwoApprovals = engine.evaluateToolRiskPolicy({
      tool: { name: 'delete-cluster', riskLevel: 'high', isIrreversible: true },
      approvalsGranted: 2,
    });
    expect(irrevTwoApprovals.allowed).toBe(true);
  });

  it('Phase 28: evaluates Policy-as-Code rules deterministically in < 50ms (allow, require-approval, deny, cross-org, budget)', () => {
    const allowLogs = engine.evaluatePolicyAsCode({
      request: {
        agentId: agentA,
        organizationId: orgA,
        action: 'read-logs',
        resource: 'service/checkout-api',
        riskLevel: 'low',
      },
      context: { actorOrganizationId: orgA },
    });
    expect(allowLogs.allowed).toBe(true);
    expect(allowLogs.requiresApproval).toBe(false);
    expect(allowLogs.matchedPolicyId).toBe('builtin-read-logs-allow');
    expect(allowLogs.evaluationDurationMs).toBeLessThan(50);

    const restartApproval = engine.evaluatePolicyAsCode({
      request: {
        agentId: agentA,
        organizationId: orgA,
        action: 'restart-service',
        resource: 'service/checkout-api',
        riskLevel: 'high',
      },
      context: { actorOrganizationId: orgA },
    });
    expect(restartApproval.allowed).toBe(false);
    expect(restartApproval.requiresApproval).toBe(true);
    expect(restartApproval.matchedPolicyId).toBe('builtin-restart-service-approval');

    const deleteProd = engine.evaluatePolicyAsCode({
      request: {
        agentId: agentA,
        organizationId: orgA,
        action: 'delete-resource',
        resource: 'cluster/payments-prod',
        environment: 'production',
        riskLevel: 'high',
      },
      context: { actorOrganizationId: orgA },
    });
    expect(deleteProd.allowed).toBe(false);
    expect(deleteProd.requiresApproval).toBe(false);
    expect(deleteProd.matchedPolicyId).toBe('builtin-delete-production-deny');

    const crossOrg = engine.evaluatePolicyAsCode({
      request: {
        agentId: agentA,
        organizationId: orgB,
        action: 'read-logs',
        resource: 'logs',
        riskLevel: 'low',
      },
      context: { actorOrganizationId: orgA },
    });
    expect(crossOrg.allowed).toBe(false);
    expect(crossOrg.matchedPolicyId).toBe('builtin-cross-tenant-deny');

    const budgetDenied = engine.evaluatePolicyAsCode({
      request: {
        agentId: agentA,
        organizationId: orgA,
        action: 'read-logs',
        resource: 'logs',
        riskLevel: 'low',
      },
      context: {
        actorOrganizationId: orgA,
        currentSpendUsd: 105,
        monthlyLimitUsd: 100,
      },
    });
    expect(budgetDenied.allowed).toBe(false);
    expect(budgetDenied.matchedPolicyId).toBe('builtin-budget-exceeded-deny');

    const customOrgAllow = engine.evaluatePolicyAsCode({
      request: {
        agentId: agentA,
        organizationId: orgA,
        action: 'scale-resource',
        resource: 'deployment/worker',
        environment: 'staging',
        riskLevel: 'low',
      },
      context: {
        actorOrganizationId: orgA,
        organizationPolicies: [
          {
            id: 'org-policy-scale-staging',
            name: 'Allow Staging Autoscale',
            description: 'Permit low-risk staging scaling automatically',
            effect: 'allow',
            priority: 400,
            condition: { action: 'scale-resource', environment: 'staging', riskLevel: 'low' },
          },
        ],
      },
    });
    expect(customOrgAllow.allowed).toBe(true);
    expect(customOrgAllow.requiresApproval).toBe(false);
    expect(customOrgAllow.matchedPolicyId).toBe('org-policy-scale-staging');
  });
});
