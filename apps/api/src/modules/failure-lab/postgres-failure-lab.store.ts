/**
 * @nexus/api - PostgreSQL Failure Lab Store
 * Phase 54: Tenant-scoped Drizzle persistence for chaos_experiments
 */

import { Injectable } from '@nestjs/common';
import { desc } from 'drizzle-orm';

import { type ChaosEnvironment, type ChaosScenario, chaosExperiments } from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import { type ChaosExperimentRecord, FailureLabStore } from './failure-lab.store';

function mapExperimentRow(row: typeof chaosExperiments.$inferSelect): ChaosExperimentRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    targetAgentId: row.targetAgentId,
    scenario: row.scenario,
    environment: row.environment,
    probability: Number(row.probability),
    durationSeconds: row.durationSeconds,
    injectedCount: row.injectedCount,
    handledCount: row.handledCount,
    recoveryTimeMs: row.recoveryTimeMs,
    resilienceScorePct: Number(row.resilienceScorePct),
    systemResponse: row.systemResponse,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

const CHAOS_COLUMNS = {
  id: chaosExperiments.id,
  organizationId: chaosExperiments.organizationId,
  targetAgentId: chaosExperiments.targetAgentId,
  scenario: chaosExperiments.scenario,
  environment: chaosExperiments.environment,
  probability: chaosExperiments.probability,
  durationSeconds: chaosExperiments.durationSeconds,
  injectedCount: chaosExperiments.injectedCount,
  handledCount: chaosExperiments.handledCount,
  recoveryTimeMs: chaosExperiments.recoveryTimeMs,
  resilienceScorePct: chaosExperiments.resilienceScorePct,
  systemResponse: chaosExperiments.systemResponse,
  createdBy: chaosExperiments.createdBy,
  createdAt: chaosExperiments.createdAt,
} as const;

@Injectable()
export class PostgresFailureLabStore extends TenantScopedPgRepository implements FailureLabStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  async createExperimentScoped(input: {
    readonly organizationId: string;
    readonly targetAgentId: string;
    readonly scenario: ChaosScenario;
    readonly environment: ChaosEnvironment;
    readonly probability: number;
    readonly durationSeconds: number;
    readonly injectedCount: number;
    readonly handledCount: number;
    readonly recoveryTimeMs: number;
    readonly resilienceScorePct: number;
    readonly systemResponse: string;
    readonly createdBy: string;
  }): Promise<ChaosExperimentRecord> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const [created] = await db
      .insert(chaosExperiments)
      .values({
        organizationId: scopedOrgId,
        targetAgentId: input.targetAgentId,
        scenario: input.scenario,
        environment: input.environment,
        probability: input.probability.toFixed(3),
        durationSeconds: input.durationSeconds,
        injectedCount: input.injectedCount,
        handledCount: input.handledCount,
        recoveryTimeMs: input.recoveryTimeMs,
        resilienceScorePct: input.resilienceScorePct.toFixed(2),
        systemResponse: input.systemResponse,
        createdBy: input.createdBy,
      })
      .returning(CHAOS_COLUMNS);

    if (created === undefined) {
      throw new Error('Failed to persist chaos experiment');
    }
    return mapExperimentRow(created);
  }

  async listExperimentsScoped(organizationId: string): Promise<readonly ChaosExperimentRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select(CHAOS_COLUMNS)
      .from(chaosExperiments)
      .where(this.scopeWhere(chaosExperiments.organizationId, scopedOrgId))
      .orderBy(desc(chaosExperiments.createdAt))
      .limit(50);

    return rows.map(mapExperimentRow);
  }
}
