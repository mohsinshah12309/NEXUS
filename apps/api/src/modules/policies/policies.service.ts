/**
 * @nexus/api - Policies Service (Versioned Policy-as-Code Evaluation & Audit)
 * Phase 28: Policy Engine
 */

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import type {
  CreatePolicyVersionRequestDTO,
  EvaluatePolicyRequestDTO,
  OrganizationPolicyResponseDTO,
  PolicyEvaluationResponseDTO,
} from '@nexus/contracts';
import { BUILTIN_POLICY_RULES, PolicyEngine } from '@nexus/policy-engine';
import {
  type AuthenticatedUser,
  type PolicyRuleDefinition,
  asAgentId,
  asOrganizationId,
} from '@nexus/shared';

import { AuditService } from '../audit/audit.service';

import { type OrganizationPolicyRecord, PoliciesStore } from './policies.store';

function toPolicyResponse(record: OrganizationPolicyRecord): OrganizationPolicyResponseDTO {
  return {
    id: record.id,
    organizationId: record.organizationId,
    name: record.name,
    description: record.description,
    version: record.version,
    rules: [...record.rules],
    isActive: record.isActive,
    approvedBy: record.approvedBy,
    createdBy: record.createdBy,
    createdAt: record.createdAt.toISOString(),
  };
}

@Injectable()
export class PoliciesService {
  private readonly policyEngine = new PolicyEngine();

  constructor(
    private readonly policiesStore: PoliciesStore,
    private readonly auditService: AuditService
  ) {}

  async createPolicyVersion(input: {
    readonly user: AuthenticatedUser;
    readonly dto: CreatePolicyVersionRequestDTO;
    readonly ipAddress?: string | undefined;
  }): Promise<OrganizationPolicyResponseDTO> {
    if (!input.dto.adminApproved) {
      throw new BadRequestException(
        'Policy modifications require explicit admin approval (adminApproved=true)'
      );
    }

    const record = await this.policiesStore.createPolicyVersionScoped({
      organizationId: input.user.organizationId,
      name: input.dto.name,
      description: input.dto.description,
      rules: input.dto.rules,
      approvedBy: input.user.userId,
      createdBy: input.user.userId,
    });

    await this.auditService.recordSecurityEvent({
      organizationId: input.user.organizationId,
      actorUserId: input.user.userId,
      actorEmail: input.user.email,
      action: 'POLICY_VERSION_CREATED',
      resource: `/api/v1/policies/${encodeURIComponent(record.name)}/v${record.version}`,
      requiredPermission: 'settings:write',
      outcome: 'allowed',
      reason: `Policy "${record.name}" version ${record.version} created with ${record.rules.length} rule(s)`,
      ipAddress: input.ipAddress ?? null,
    });

    return toPolicyResponse(record);
  }

  async listPolicies(organizationId: string): Promise<{
    readonly builtinRules: readonly PolicyRuleDefinition[];
    readonly policies: readonly OrganizationPolicyResponseDTO[];
  }> {
    const active = await this.policiesStore.listActivePoliciesScoped(organizationId);
    return {
      builtinRules: BUILTIN_POLICY_RULES,
      policies: active.map(toPolicyResponse),
    };
  }

  async listPolicyVersions(
    organizationId: string,
    name: string
  ): Promise<readonly OrganizationPolicyResponseDTO[]> {
    const versions = await this.policiesStore.listPolicyVersionsScoped(organizationId, name);
    return versions.map(toPolicyResponse);
  }

  async togglePolicyActive(input: {
    readonly user: AuthenticatedUser;
    readonly policyId: string;
    readonly isActive: boolean;
    readonly ipAddress?: string | undefined;
  }): Promise<OrganizationPolicyResponseDTO> {
    const updated = await this.policiesStore.setPolicyActiveScoped(
      input.user.organizationId,
      input.policyId,
      input.isActive
    );
    if (updated === undefined) {
      throw new NotFoundException(`Policy "${input.policyId}" not found in active organization`);
    }

    await this.auditService.recordSecurityEvent({
      organizationId: input.user.organizationId,
      actorUserId: input.user.userId,
      actorEmail: input.user.email,
      action: input.isActive ? 'POLICY_ENABLED' : 'POLICY_DISABLED',
      resource: `/api/v1/policies/${updated.id}`,
      requiredPermission: 'settings:write',
      outcome: 'allowed',
      reason: `Policy "${updated.name}" set active=${String(input.isActive)}`,
      ipAddress: input.ipAddress ?? null,
    });

    return toPolicyResponse(updated);
  }

  async evaluateAction(input: {
    readonly user: AuthenticatedUser;
    readonly dto: EvaluatePolicyRequestDTO;
  }): Promise<PolicyEvaluationResponseDTO> {
    const active = await this.policiesStore.listActivePoliciesScoped(input.user.organizationId);
    const orgRules = active.flatMap((policy) => policy.rules);

    const targetOrgId = input.dto.targetOrganizationId ?? input.user.organizationId;
    const result = this.policyEngine.evaluatePolicyAsCode({
      request: {
        agentId: asAgentId(input.dto.agentId),
        organizationId: asOrganizationId(targetOrgId),
        action: input.dto.action,
        resource: input.dto.resource,
        riskLevel: input.dto.riskLevel,
        environment: input.dto.environment,
        isIrreversible: input.dto.isIrreversible,
      },
      context: {
        actorOrganizationId: asOrganizationId(input.user.organizationId),
        budgetExceeded: input.dto.budgetExceeded,
        currentSpendUsd: input.dto.currentSpendUsd,
        monthlyLimitUsd: input.dto.monthlyLimitUsd,
        organizationPolicies: orgRules,
      },
    });

    if (!result.allowed && !result.requiresApproval) {
      await this.auditService.recordSecurityEvent({
        organizationId: input.user.organizationId,
        actorUserId: input.user.userId,
        actorEmail: input.user.email,
        action: 'POLICY_EVALUATION_DENIED',
        resource: input.dto.resource,
        requiredPermission: null,
        outcome: 'denied',
        reason: result.reason,
      });
    }

    return result;
  }
}
