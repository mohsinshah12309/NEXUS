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
});
