/**
 * @nexus/api - PostgreSQL Organization Policies Store (Drizzle ORM)
 * Phase 28: Versioned Policy-as-Code persistence per organization
 */

import { Injectable } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';

import { type OrganizationPolicyRow, organizationPolicies } from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import {
  type CreatePolicyVersionRecordInput,
  type OrganizationPolicyRecord,
  PoliciesStore,
} from './policies.store';

const POLICY_SELECT_COLUMNS = {
  id: organizationPolicies.id,
  organizationId: organizationPolicies.organizationId,
  name: organizationPolicies.name,
  description: organizationPolicies.description,
  version: organizationPolicies.version,
  rules: organizationPolicies.rules,
  isActive: organizationPolicies.isActive,
  approvedBy: organizationPolicies.approvedBy,
  createdBy: organizationPolicies.createdBy,
  createdAt: organizationPolicies.createdAt,
} as const;

function mapPolicyRow(row: OrganizationPolicyRow): OrganizationPolicyRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    description: row.description,
    version: row.version,
    rules: row.rules,
    isActive: row.isActive,
    approvedBy: row.approvedBy,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class PostgresPoliciesStore extends TenantScopedPgRepository implements PoliciesStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  async createPolicyVersionScoped(
    input: CreatePolicyVersionRecordInput
  ): Promise<OrganizationPolicyRecord> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    return db.transaction(async (tx) => {
      const existingLatest = await tx
        .select({ version: organizationPolicies.version })
        .from(organizationPolicies)
        .where(
          this.scopeWhere(
            organizationPolicies.organizationId,
            scopedOrgId,
            eq(organizationPolicies.name, input.name)
          )
        )
        .orderBy(desc(organizationPolicies.version))
        .limit(1);

      const nextVersion = (existingLatest[0]?.version ?? 0) + 1;

      await tx
        .update(organizationPolicies)
        .set({ isActive: false })
        .where(
          this.scopeWhere(
            organizationPolicies.organizationId,
            scopedOrgId,
            eq(organizationPolicies.name, input.name),
            eq(organizationPolicies.isActive, true)
          )
        );

      const inserted = await tx
        .insert(organizationPolicies)
        .values({
          organizationId: scopedOrgId,
          name: input.name,
          description: input.description,
          version: nextVersion,
          rules: [...input.rules],
          isActive: true,
          approvedBy: input.approvedBy,
          createdBy: input.createdBy,
        })
        .returning(POLICY_SELECT_COLUMNS);

      const created = inserted[0];
      if (created === undefined) {
        throw new Error('Failed to create versioned organization policy');
      }
      return mapPolicyRow(created);
    });
  }

  async listActivePoliciesScoped(
    organizationId: string
  ): Promise<readonly OrganizationPolicyRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const rows = await db
      .select(POLICY_SELECT_COLUMNS)
      .from(organizationPolicies)
      .where(
        this.scopeWhere(
          organizationPolicies.organizationId,
          scopedOrgId,
          eq(organizationPolicies.isActive, true)
        )
      )
      .orderBy(desc(organizationPolicies.createdAt));

    return rows.map(mapPolicyRow);
  }

  async listPolicyVersionsScoped(
    organizationId: string,
    name: string
  ): Promise<readonly OrganizationPolicyRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const rows = await db
      .select(POLICY_SELECT_COLUMNS)
      .from(organizationPolicies)
      .where(
        this.scopeWhere(
          organizationPolicies.organizationId,
          scopedOrgId,
          eq(organizationPolicies.name, name)
        )
      )
      .orderBy(desc(organizationPolicies.version));

    return rows.map(mapPolicyRow);
  }

  async setPolicyActiveScoped(
    organizationId: string,
    policyId: string,
    isActive: boolean
  ): Promise<OrganizationPolicyRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const [updated] = await db
      .update(organizationPolicies)
      .set({ isActive })
      .where(
        this.scopeWhere(
          organizationPolicies.organizationId,
          scopedOrgId,
          eq(organizationPolicies.id, policyId)
        )
      )
      .returning(POLICY_SELECT_COLUMNS);

    return updated !== undefined ? mapPolicyRow(updated) : undefined;
  }
}
