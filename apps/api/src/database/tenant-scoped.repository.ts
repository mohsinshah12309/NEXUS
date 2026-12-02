/**
 * @nexus/api - Base Tenant-Scoped PostgreSQL Repository
 * Phase 11: Automatically adds organizationId filters to Drizzle queries and verifies tenant ownership
 */

import { ForbiddenException } from '@nestjs/common';
import { type SQL, and, eq } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

import { PolicyEngine } from '@nexus/policy-engine';

export abstract class TenantScopedPgRepository {
  protected readonly policyEngine = new PolicyEngine();

  protected requireOrganizationId(organizationId: string): string {
    const trimmed = organizationId.trim();
    if (trimmed.length === 0) {
      throw new ForbiddenException('Cross-tenant access denied: missing organizationId context');
    }
    return trimmed;
  }

  /**
   * Prepend an immutable `eq(orgColumn, organizationId)` tenant filter to all Drizzle predicates.
   */
  protected scopeWhere(
    orgColumn: AnyPgColumn,
    organizationId: string,
    ...additionalPredicates: readonly (SQL | undefined)[]
  ): SQL {
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const tenantCondition = eq(orgColumn, scopedOrgId);
    const filtered = additionalPredicates.filter(
      (predicate): predicate is SQL => predicate !== undefined
    );

    if (filtered.length === 0) {
      return tenantCondition;
    }

    const combined = and(tenantCondition, ...filtered);
    if (combined === undefined) {
      return tenantCondition;
    }

    return combined;
  }

  protected assertRecordBelongsToOrg<TRecord extends { readonly organizationId: string }>(
    actorOrganizationId: string,
    record: TRecord,
    action = 'READ',
    resource = 'tenant_record'
  ): TRecord {
    const decision = this.policyEngine.evaluateTenantAccess({
      actorOrganizationId,
      targetOrganizationId: record.organizationId,
      action,
      resource,
    });

    if (!decision.allowed) {
      throw new ForbiddenException(decision.reason);
    }

    return record;
  }
}
