/**
 * @nexus/api - Failure Lab Service
 * Phase 54: Executes sandbox/staging chaos injection experiments, blocks prod by default & records audit
 */

import { ForbiddenException, Injectable, Optional } from '@nestjs/common';

import type { ChaosExperimentResponseDTO, RunChaosExperimentRequestDTO } from '@nexus/contracts';
import {
  type AuthenticatedUser,
  calculateChaosResilienceScore,
  isChaosEnvironmentAllowed,
  runDeterministicChaosExperiment,
} from '@nexus/shared';

import { AuditService } from '../audit/audit.service';

import { type ChaosExperimentRecord, FailureLabStore } from './failure-lab.store';

function toChaosResponse(rec: ChaosExperimentRecord): ChaosExperimentResponseDTO {
  return {
    id: rec.id,
    organizationId: rec.organizationId,
    targetAgentId: rec.targetAgentId,
    scenario: rec.scenario,
    environment: rec.environment,
    probability: rec.probability,
    durationSeconds: rec.durationSeconds,
    injectedCount: rec.injectedCount,
    handledCount: rec.handledCount,
    recoveryTimeMs: rec.recoveryTimeMs,
    resilienceScorePct: rec.resilienceScorePct,
    systemResponse: rec.systemResponse,
    createdBy: rec.createdBy,
    createdAt: rec.createdAt.toISOString(),
  };
}

@Injectable()
export class FailureLabService {
  constructor(
    private readonly failureLabStore: FailureLabStore,
    @Optional() private readonly auditService?: AuditService
  ) {}

  async runExperiment(
    actor: AuthenticatedUser,
    input: RunChaosExperimentRequestDTO
  ): Promise<ChaosExperimentResponseDTO> {
    if (!isChaosEnvironmentAllowed(input.environment, input.allowProductionOverride)) {
      await this.auditService?.recordSecurityEvent({
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'CHAOS_PRODUCTION_BLOCKED',
        resource: `failure-lab/${input.scenario}`,
        requiredPermission: 'settings:write',
        outcome: 'denied',
        reason: 'Chaos injection is restricted to sandbox/staging environments by default',
        ipAddress: null,
      });
      throw new ForbiddenException(
        'Safety lock: chaos injection is allowed only in sandbox/staging organizations by default'
      );
    }

    const outcome = runDeterministicChaosExperiment({
      scenario: input.scenario,
      probability: input.probability,
      durationSeconds: input.durationSeconds,
      targetAgentId: input.targetAgentId,
      environment: input.environment,
    });

    const created = await this.failureLabStore.createExperimentScoped({
      organizationId: actor.organizationId,
      targetAgentId: input.targetAgentId,
      scenario: outcome.scenario,
      environment: input.environment,
      probability: input.probability,
      durationSeconds: input.durationSeconds,
      injectedCount: outcome.injectedCount,
      handledCount: outcome.handledCount,
      recoveryTimeMs: outcome.recoveryTimeMs,
      resilienceScorePct: outcome.resilienceScorePct,
      systemResponse: outcome.systemResponse,
      createdBy: actor.userId,
    });

    await this.auditService?.recordSecurityEvent({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'CHAOS_EXPERIMENT_EXECUTED',
      resource: `failure-lab/${created.id}`,
      requiredPermission: 'settings:write',
      outcome: 'allowed',
      reason: `Scenario ${created.scenario} on ${created.targetAgentId} (${created.environment}) -> ${created.resilienceScorePct}% resilience`,
      ipAddress: null,
    });

    return toChaosResponse(created);
  }

  async listExperiments(organizationId: string): Promise<{
    readonly items: readonly ChaosExperimentResponseDTO[];
    readonly overallResilienceScorePct: number;
  }> {
    const rows = await this.failureLabStore.listExperimentsScoped(organizationId);
    const overallResilienceScorePct = calculateChaosResilienceScore(rows);
    return {
      items: rows.map(toChaosResponse),
      overallResilienceScorePct,
    };
  }
}
