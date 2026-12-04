/**
 * @nexus/api - PostgreSQL Canary Deployment Store
 * Phase 48: Tenant-scoped Drizzle persistence for canary_deployments
 */

import { Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';

import {
  type CanaryCohortMetrics,
  type CanaryStatus,
  type CanarySuccessCriteria,
  canaryDeployments,
} from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import { type CanaryDeploymentRecord, CanaryStore } from './canary.store';

function mapCanaryRow(row: typeof canaryDeployments.$inferSelect): CanaryDeploymentRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    agentId: row.agentId,
    baselineVersionNumber: row.baselineVersionNumber,
    canaryVersionNumber: row.canaryVersionNumber,
    percentage: row.percentage,
    durationMinutes: row.durationMinutes,
    successCriteria: { ...row.successCriteria },
    baselineMetrics: { ...row.baselineMetrics },
    canaryMetrics: { ...row.canaryMetrics },
    status: row.status,
    decisionReason: row.decisionReason,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    createdBy: row.createdBy,
    updatedAt: row.updatedAt,
  };
}

const CANARY_COLUMNS = {
  id: canaryDeployments.id,
  organizationId: canaryDeployments.organizationId,
  agentId: canaryDeployments.agentId,
  baselineVersionNumber: canaryDeployments.baselineVersionNumber,
  canaryVersionNumber: canaryDeployments.canaryVersionNumber,
  percentage: canaryDeployments.percentage,
  durationMinutes: canaryDeployments.durationMinutes,
  successCriteria: canaryDeployments.successCriteria,
  baselineMetrics: canaryDeployments.baselineMetrics,
  canaryMetrics: canaryDeployments.canaryMetrics,
  status: canaryDeployments.status,
  decisionReason: canaryDeployments.decisionReason,
  startedAt: canaryDeployments.startedAt,
  endedAt: canaryDeployments.endedAt,
  createdBy: canaryDeployments.createdBy,
  updatedAt: canaryDeployments.updatedAt,
} as const;

@Injectable()
export class PostgresCanaryStore extends TenantScopedPgRepository implements CanaryStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  async createCanaryScoped(input: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly baselineVersionNumber: number;
    readonly canaryVersionNumber: number;
    readonly percentage: number;
    readonly durationMinutes: number;
    readonly successCriteria: CanarySuccessCriteria;
    readonly createdBy: string;
  }): Promise<CanaryDeploymentRecord> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const emptyMetrics: CanaryCohortMetrics = {
      sampleCount: 0,
      errorCount: 0,
      errorRatePct: 0,
      avgLatencyMs: 0,
      avgCostUsd: 0,
    };

    const [created] = await db
      .insert(canaryDeployments)
      .values({
        organizationId: scopedOrgId,
        agentId: input.agentId,
        baselineVersionNumber: input.baselineVersionNumber,
        canaryVersionNumber: input.canaryVersionNumber,
        percentage: input.percentage,
        durationMinutes: input.durationMinutes,
        successCriteria: input.successCriteria,
        baselineMetrics: emptyMetrics,
        canaryMetrics: emptyMetrics,
        status: 'active',
        decisionReason: null,
        createdBy: input.createdBy,
      })
      .returning(CANARY_COLUMNS);

    if (created === undefined) {
      throw new Error('Failed to create canary deployment');
    }
    return mapCanaryRow(created);
  }

  async findActiveCanaryScoped(
    organizationId: string,
    agentId: string
  ): Promise<CanaryDeploymentRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select(CANARY_COLUMNS)
      .from(canaryDeployments)
      .where(
        this.scopeWhere(
          canaryDeployments.organizationId,
          scopedOrgId,
          eq(canaryDeployments.agentId, agentId),
          eq(canaryDeployments.status, 'active')
        )
      )
      .orderBy(desc(canaryDeployments.startedAt))
      .limit(1);

    const row = rows[0];
    return row !== undefined ? mapCanaryRow(row) : undefined;
  }

  async listCanaryHistoryScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly CanaryDeploymentRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select(CANARY_COLUMNS)
      .from(canaryDeployments)
      .where(
        this.scopeWhere(
          canaryDeployments.organizationId,
          scopedOrgId,
          eq(canaryDeployments.agentId, agentId)
        )
      )
      .orderBy(desc(canaryDeployments.startedAt))
      .limit(50);

    return rows.map(mapCanaryRow);
  }

  async updateCanaryMetricsScoped(input: {
    readonly organizationId: string;
    readonly canaryId: string;
    readonly baselineMetrics: CanaryCohortMetrics;
    readonly canaryMetrics: CanaryCohortMetrics;
  }): Promise<CanaryDeploymentRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const [updated] = await db
      .update(canaryDeployments)
      .set({
        baselineMetrics: input.baselineMetrics,
        canaryMetrics: input.canaryMetrics,
        updatedAt: new Date(),
      })
      .where(
        and(
          this.scopeWhere(canaryDeployments.organizationId, scopedOrgId),
          eq(canaryDeployments.id, input.canaryId)
        )
      )
      .returning(CANARY_COLUMNS);

    return updated !== undefined ? mapCanaryRow(updated) : undefined;
  }

  async finalizeCanaryScoped(input: {
    readonly organizationId: string;
    readonly canaryId: string;
    readonly status: Exclude<CanaryStatus, 'active'>;
    readonly decisionReason: string;
    readonly percentage?: number | undefined;
  }): Promise<CanaryDeploymentRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const now = new Date();
    const [updated] = await db
      .update(canaryDeployments)
      .set({
        status: input.status,
        decisionReason: input.decisionReason,
        ...(input.percentage !== undefined ? { percentage: input.percentage } : {}),
        endedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          this.scopeWhere(canaryDeployments.organizationId, scopedOrgId),
          eq(canaryDeployments.id, input.canaryId)
        )
      )
      .returning(CANARY_COLUMNS);

    return updated !== undefined ? mapCanaryRow(updated) : undefined;
  }
}
