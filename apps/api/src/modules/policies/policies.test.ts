import 'reflect-metadata';
import crypto from 'node:crypto';

import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { asOrganizationId, asUserId, type AuthenticatedUser } from '@nexus/shared';

import type { AuditService } from '../audit/audit.service';

import { PoliciesService } from './policies.service';
import {
  type CreatePolicyVersionRecordInput,
  type OrganizationPolicyRecord,
  PoliciesStore,
} from './policies.store';

class InMemoryPoliciesStore extends PoliciesStore {
  private readonly rows: OrganizationPolicyRecord[] = [];

  async createPolicyVersionScoped(
    input: CreatePolicyVersionRecordInput
  ): Promise<OrganizationPolicyRecord> {
    const existing = this.rows.filter(
      (r) => r.organizationId === input.organizationId && r.name === input.name
    );
    const nextVersion = existing.reduce((max, r) => Math.max(max, r.version), 0) + 1;

    for (let idx = 0; idx < this.rows.length; idx += 1) {
      const current = this.rows[idx];
      if (
        current !== undefined &&
        current.organizationId === input.organizationId &&
        current.name === input.name &&
        current.isActive
      ) {
        this.rows[idx] = { ...current, isActive: false };
      }
    }

    const created: OrganizationPolicyRecord = {
      id: crypto.randomUUID(),
      organizationId: input.organizationId,
      name: input.name,
      description: input.description,
      version: nextVersion,
      rules: [...input.rules],
      isActive: true,
      approvedBy: input.approvedBy,
      createdBy: input.createdBy,
      createdAt: new Date(),
    };
    this.rows.push(created);
    return created;
  }

  async listActivePoliciesScoped(
    organizationId: string
  ): Promise<readonly OrganizationPolicyRecord[]> {
    return this.rows.filter((r) => r.organizationId === organizationId && r.isActive);
  }

  async listPolicyVersionsScoped(
    organizationId: string,
    name: string
  ): Promise<readonly OrganizationPolicyRecord[]> {
    return this.rows
      .filter((r) => r.organizationId === organizationId && r.name === name)
      .sort((a, b) => b.version - a.version);
  }

  async setPolicyActiveScoped(
    organizationId: string,
    policyId: string,
    isActive: boolean
  ): Promise<OrganizationPolicyRecord | undefined> {
    const idx = this.rows.findIndex(
      (r) => r.organizationId === organizationId && r.id === policyId
    );
    const existing = this.rows[idx];
    if (existing === undefined) return undefined;
    const updated: OrganizationPolicyRecord = { ...existing, isActive };
    this.rows[idx] = updated;
    return updated;
  }
}

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ADMIN_A: AuthenticatedUser = {
  userId: asUserId('22222222-2222-4222-8222-222222222222'),
  email: 'admin@nexus.dev',
  organizationId: asOrganizationId(ORG_A),
  role: 'admin',
};

describe('Phase 28 PoliciesService unit tests', () => {
  it('versions org policies with admin approval & audit logging and evaluates in < 50ms', async () => {
    const store = new InMemoryPoliciesStore();
    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'audit-pol' });
    const service = new PoliciesService(store, { recordSecurityEvent } as unknown as AuditService);

    await expect(
      service.createPolicyVersion({
        user: ADMIN_A,
        dto: {
          name: 'staging-scale-policy',
          description: 'Allow staging autoscale',
          adminApproved: false,
          rules: [
            {
              id: 'rule-1',
              name: 'Allow staging scale',
              description: 'Allow low risk scaling in staging',
              effect: 'allow',
              priority: 200,
              condition: { action: 'scale-resource', environment: 'staging' },
            },
          ],
        },
      })
    ).rejects.toBeInstanceOf(BadRequestException);

    const v1 = await service.createPolicyVersion({
      user: ADMIN_A,
      dto: {
        name: 'staging-scale-policy',
        description: 'Allow staging autoscale',
        adminApproved: true,
        rules: [
          {
            id: 'rule-1',
            name: 'Allow staging scale',
            description: 'Allow low risk scaling in staging',
            effect: 'allow',
            priority: 200,
            condition: { action: 'scale-resource', environment: 'staging' },
          },
        ],
      },
    });
    expect(v1.version).toBe(1);
    expect(v1.isActive).toBe(true);

    const v2 = await service.createPolicyVersion({
      user: ADMIN_A,
      dto: {
        name: 'staging-scale-policy',
        description: 'Require approval for staging scale v2',
        adminApproved: true,
        rules: [
          {
            id: 'rule-1-v2',
            name: 'Approve staging scale',
            description: 'Require approval in v2',
            effect: 'require-approval',
            priority: 250,
            condition: { action: 'scale-resource', environment: 'staging' },
          },
        ],
      },
    });
    expect(v2.version).toBe(2);

    const versions = await service.listPolicyVersions(ORG_A, 'staging-scale-policy');
    expect(versions.map((v) => v.version)).toEqual([2, 1]);
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'POLICY_VERSION_CREATED',
        requiredPermission: 'settings:write',
      })
    );

    const evalRes = await service.evaluateAction({
      user: ADMIN_A,
      dto: {
        agentId: 'agent-1',
        action: 'scale-resource',
        resource: 'deployment/worker-staging',
        riskLevel: 'low',
        environment: 'staging',
      },
    });
    expect(evalRes.allowed).toBe(false);
    expect(evalRes.requiresApproval).toBe(true);
    expect(evalRes.evaluationDurationMs).toBeLessThan(50);

    const deniedProd = await service.evaluateAction({
      user: ADMIN_A,
      dto: {
        agentId: 'agent-1',
        action: 'delete-database',
        resource: 'postgres-production',
        environment: 'production',
        riskLevel: 'high',
      },
    });
    expect(deniedProd.allowed).toBe(false);
    expect(deniedProd.requiresApproval).toBe(false);
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'POLICY_EVALUATION_DENIED',
        outcome: 'denied',
      })
    );

    const toggled = await service.togglePolicyActive({
      user: ADMIN_A,
      policyId: v2.id,
      isActive: false,
    });
    expect(toggled.isActive).toBe(false);
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'POLICY_DISABLED',
      })
    );
  });
});
