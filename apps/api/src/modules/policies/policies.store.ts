/**
 * @nexus/api - Organization Policies Persistence Abstraction
 * Phase 28: Policy Engine (Policy-as-Code)
 */

import type { PolicyRuleDefinition } from '@nexus/shared';

export interface OrganizationPolicyRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly description: string;
  readonly version: number;
  readonly rules: readonly PolicyRuleDefinition[];
  readonly isActive: boolean;
  readonly approvedBy: string;
  readonly createdBy: string;
  readonly createdAt: Date;
}

export interface CreatePolicyVersionRecordInput {
  readonly organizationId: string;
  readonly name: string;
  readonly description: string;
  readonly rules: readonly PolicyRuleDefinition[];
  readonly approvedBy: string;
  readonly createdBy: string;
}

export abstract class PoliciesStore {
  abstract createPolicyVersionScoped(
    input: CreatePolicyVersionRecordInput
  ): Promise<OrganizationPolicyRecord>;

  abstract listActivePoliciesScoped(
    organizationId: string
  ): Promise<readonly OrganizationPolicyRecord[]>;

  abstract listPolicyVersionsScoped(
    organizationId: string,
    name: string
  ): Promise<readonly OrganizationPolicyRecord[]>;

  abstract setPolicyActiveScoped(
    organizationId: string,
    policyId: string,
    isActive: boolean
  ): Promise<OrganizationPolicyRecord | undefined>;
}
