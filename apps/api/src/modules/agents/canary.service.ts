/**
 * @nexus/api - Canary Deployment Service
 * Phase 48: Traffic routing, baseline comparison, auto-promote & auto-rollback orchestration
 */

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  type CanaryDeploymentResponseDTO,
  type CanaryEvaluationResponseDTO,
  type CanaryRouteResponseDTO,
  type RecordCanarySampleRequestDTO,
  type StartCanaryDeploymentRequestDTO,
  UUIDSchema,
} from '@nexus/contracts';
import {
  type AuthenticatedUser,
  appendCanarySample,
  evaluateCanaryHealth,
  selectCanaryCohort,
} from '@nexus/shared';

import { AuditService } from '../audit/audit.service';

import { AgentsStore } from './agents.store';
import { type CanaryDeploymentRecord, CanaryStore } from './canary.store';

function validateUuidOrThrow(value: string, label: string): string {
  const parsed = UUIDSchema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestException(`Invalid ${label}: expected UUID`);
  }
  return parsed.data;
}

function toCanaryResponse(record: CanaryDeploymentRecord): CanaryDeploymentResponseDTO {
  return {
    id: record.id,
    organizationId: record.organizationId,
    agentId: record.agentId,
    baselineVersionNumber: record.baselineVersionNumber,
    canaryVersionNumber: record.canaryVersionNumber,
    percentage: record.percentage,
    durationMinutes: record.durationMinutes,
    successCriteria: { ...record.successCriteria },
    baselineMetrics: { ...record.baselineMetrics },
    canaryMetrics: { ...record.canaryMetrics },
    status: record.status,
    decisionReason: record.decisionReason,
    startedAt: record.startedAt.toISOString(),
    endedAt: record.endedAt !== null ? record.endedAt.toISOString() : null,
    createdBy: record.createdBy,
    updatedAt: record.updatedAt.toISOString(),
  };
}

@Injectable()
export class CanaryService {
  constructor(
    private readonly canaryStore: CanaryStore,
    private readonly agentsStore: AgentsStore,
    @Optional() private readonly auditService?: AuditService
  ) {}

  async startCanary(
    actor: AuthenticatedUser,
    agentId: string,
    input: StartCanaryDeploymentRequestDTO
  ): Promise<CanaryDeploymentResponseDTO> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const agent = await this.agentsStore.findAgentByIdScoped(actor.organizationId, validId);
    if (agent === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    const active = await this.canaryStore.findActiveCanaryScoped(actor.organizationId, validId);
    if (active !== undefined) {
      throw new ConflictException(
        `Agent "${validId}" already has an active canary deployment (${active.id})`
      );
    }

    const baselineVersion = input.baselineVersionNumber ?? agent.version;
    if (input.canaryVersionNumber === baselineVersion) {
      throw new BadRequestException(
        'Canary version number must differ from baseline version number'
      );
    }

    const created = await this.canaryStore.createCanaryScoped({
      organizationId: actor.organizationId,
      agentId: validId,
      baselineVersionNumber: baselineVersion,
      canaryVersionNumber: input.canaryVersionNumber,
      percentage: input.percentage,
      durationMinutes: input.durationMinutes,
      successCriteria: { ...input.successCriteria },
      createdBy: actor.userId,
    });

    await this.auditService?.recordSecurityEvent({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'CANARY_DEPLOYMENT_STARTED',
      resource: `agents/${validId}/canary/${created.id}`,
      requiredPermission: 'agents:write',
      outcome: 'allowed',
      reason: `Started ${created.percentage}% canary v${created.canaryVersionNumber} vs v${created.baselineVersionNumber}`,
      ipAddress: null,
    });

    return toCanaryResponse(created);
  }

  async getActiveCanary(
    organizationId: string,
    agentId: string
  ): Promise<CanaryDeploymentResponseDTO | null> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const active = await this.canaryStore.findActiveCanaryScoped(organizationId, validId);
    return active !== undefined ? toCanaryResponse(active) : null;
  }

  async listCanaryHistory(
    organizationId: string,
    agentId: string
  ): Promise<readonly CanaryDeploymentResponseDTO[]> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const rows = await this.canaryStore.listCanaryHistoryScoped(organizationId, validId);
    return rows.map(toCanaryResponse);
  }

  async routeTraffic(
    organizationId: string,
    agentId: string,
    incidentKey: string
  ): Promise<CanaryRouteResponseDTO> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const agent = await this.agentsStore.findAgentByIdScoped(organizationId, validId);
    if (agent === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    const active = await this.canaryStore.findActiveCanaryScoped(organizationId, validId);
    if (active === undefined) {
      return {
        agentId: validId,
        routingKey: incidentKey,
        cohort: 'baseline',
        selectedVersionNumber: agent.version,
        canaryId: null,
        canaryPercentage: 0,
      };
    }

    const cohort = selectCanaryCohort(`${validId}:${incidentKey}`, active.percentage);
    return {
      agentId: validId,
      routingKey: incidentKey,
      cohort,
      selectedVersionNumber:
        cohort === 'canary' ? active.canaryVersionNumber : active.baselineVersionNumber,
      canaryId: active.id,
      canaryPercentage: active.percentage,
    };
  }

  async recordSampleAndEvaluate(
    actor: AuthenticatedUser,
    agentId: string,
    sample: RecordCanarySampleRequestDTO,
    now: Date = new Date()
  ): Promise<CanaryEvaluationResponseDTO> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const active = await this.canaryStore.findActiveCanaryScoped(actor.organizationId, validId);
    if (active === undefined) {
      throw new NotFoundException(`No active canary deployment found for agent "${validId}"`);
    }

    const nextBaseline =
      sample.cohort === 'baseline'
        ? appendCanarySample(active.baselineMetrics, sample)
        : active.baselineMetrics;
    const nextCanary =
      sample.cohort === 'canary'
        ? appendCanarySample(active.canaryMetrics, sample)
        : active.canaryMetrics;

    const updated = await this.canaryStore.updateCanaryMetricsScoped({
      organizationId: actor.organizationId,
      canaryId: active.id,
      baselineMetrics: nextBaseline,
      canaryMetrics: nextCanary,
    });
    if (updated === undefined) {
      throw new NotFoundException(`Canary "${active.id}" could not be updated`);
    }

    return this.applyCanaryEvaluation(actor, updated, now);
  }

  async evaluateActiveCanary(
    actor: AuthenticatedUser,
    agentId: string,
    now: Date = new Date()
  ): Promise<CanaryEvaluationResponseDTO> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const active = await this.canaryStore.findActiveCanaryScoped(actor.organizationId, validId);
    if (active === undefined) {
      throw new NotFoundException(`No active canary deployment found for agent "${validId}"`);
    }
    return this.applyCanaryEvaluation(actor, active, now);
  }

  private async applyCanaryEvaluation(
    actor: AuthenticatedUser,
    record: CanaryDeploymentRecord,
    now: Date
  ): Promise<CanaryEvaluationResponseDTO> {
    const outcome = evaluateCanaryHealth(record, now);

    if (outcome.action === 'continue') {
      return {
        ...outcome,
        reasons: [...outcome.reasons],
        canary: toCanaryResponse(record),
      };
    }

    const finalStatus = outcome.action === 'auto_promote' ? 'promoted' : 'rolled_back';
    const decisionReason = outcome.reasons.join('; ');
    const finalized = await this.canaryStore.finalizeCanaryScoped({
      organizationId: actor.organizationId,
      canaryId: record.id,
      status: finalStatus,
      decisionReason,
      ...(finalStatus === 'promoted' ? { percentage: 100 } : {}),
    });
    const finalRecord = finalized ?? record;

    await this.auditService?.recordSecurityEvent({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action:
        finalStatus === 'promoted' ? 'CANARY_AUTO_PROMOTED' : 'CANARY_AUTO_ROLLED_BACK',
      resource: `agents/${record.agentId}/canary/${record.id}`,
      requiredPermission: 'agents:write',
      outcome: 'allowed',
      reason: decisionReason,
      ipAddress: null,
    });

    return {
      ...outcome,
      reasons: [...outcome.reasons],
      canary: toCanaryResponse(finalRecord),
    };
  }
}
