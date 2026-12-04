/**
 * @nexus/api - Agents Lifecycle, Identity, Tool Permissions & Credential Service
 * Phase 13 & Phase 14: Agent CRUD, readiness scorecards, evaluation-gated promotion, and credentials
 */

import crypto from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import {
  type AgentCredentialCreatedResponseDTO,
  type AgentCredentialResponseDTO,
  type AgentDetailsResponseDTO,
  type AgentReleaseResponseDTO,
  type AgentResponseDTO,
  type AgentToolCheckResponseDTO,
  type AgentToolPermissionResponseDTO,
  type AgentVersionDiffResponseDTO,
  type AgentVersionResponseDTO,
  type CreateAgentCredentialRequestDTO,
  type CreateAgentRequestDTO,
  type EvaluateAgentRequestDTO,
  type ListAgentsQueryDTO,
  type PaginatedAgentsResponseDTO,
  type PromoteAgentRequestDTO,
  type PromoteToProductionRequestDTO,
  type PromoteToStagingRequestDTO,
  type RollbackAgentRequestDTO,
  type RollbackAgentResponseDTO,
  type UpdateAgentRequestDTO,
  UUIDSchema,
} from '@nexus/contracts';
import { EvaluationRunner } from '@nexus/evaluations';
import { Observability } from '@nexus/observability';
import { PolicyEngine } from '@nexus/policy-engine';
import {
  type AgentEvaluationMetrics,
  type AgentIdentityContext,
  type AgentLifecycleState,
  type AgentReadinessScorecard,
  type AuthenticatedUser,
  DEFAULT_AGENT_CREDENTIAL_TTL_SECONDS,
  type EvaluationCase,
  asAgentCredentialId,
  asAgentId,
  asOrganizationId,
  asUserId,
  computeAgentReadinessScorecard,
  computeAgentReleaseNotes,
  transitionAgentStatus,
} from '@nexus/shared';

import { AuditService } from '../audit/audit.service';
import { UsersService } from '../users/users.service';

import {
  type AgentCredentialRecord,
  type AgentRecord,
  type AgentReleaseRecord,
  type AgentToolPermissionRecord,
  type AgentVersionSnapshotRecord,
  AgentsStore,
} from './agents.store';

export interface AgentCredentialTokenPayload {
  readonly sub: string;
  readonly orgId: string;
  readonly credentialId: string;
  readonly scopes: readonly string[];
  readonly toolPermissions: readonly string[];
  readonly type: 'agent';
  readonly jti: string;
}

export function hashAgentCredentialToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function validateUuidOrThrow(value: string, label: string): string {
  const parsed = UUIDSchema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestException(`${label} must be a valid UUID`);
  }
  return parsed.data;
}

function toAgentResponse(record: AgentRecord): AgentResponseDTO {
  const scorecard = computeAgentReadinessScorecard({
    status: record.status,
    budgetLimit: record.budgetLimit,
    modelConfig: record.modelConfig,
    evaluationSummary: record.evaluationSummary,
  });

  return {
    id: record.id,
    organizationId: record.organizationId,
    name: record.name,
    description: record.description,
    prompt: record.prompt,
    status: record.status,
    version: record.version,
    modelConfig: record.modelConfig,
    toolPermissions: [...record.toolPermissions],
    budgetLimit: record.budgetLimit,
    createdBy: record.createdBy,
    readinessScorecard: {
      ...scorecard,
      checklist: [...scorecard.checklist],
      blockers: [...scorecard.blockers],
    },
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function toAgentToolPermissionResponse(
  record: AgentToolPermissionRecord
): AgentToolPermissionResponseDTO {
  return {
    id: record.id,
    agentId: record.agentId,
    organizationId: record.organizationId,
    toolName: record.toolName,
    allowed: record.allowed,
    grantedBy: record.grantedBy,
    grantedAt: record.grantedAt.toISOString(),
  };
}

function toAgentCredentialResponse(record: AgentCredentialRecord): AgentCredentialResponseDTO {
  return {
    id: record.id,
    agentId: record.agentId,
    organizationId: record.organizationId,
    scopes: [...record.scopes],
    expiresAt: record.expiresAt.toISOString(),
    ...(record.revokedAt !== null ? { revokedAt: record.revokedAt.toISOString() } : {}),
    createdBy: record.createdBy,
    createdAt: record.createdAt.toISOString(),
  };
}

function toLifecycleState(record: AgentRecord): AgentLifecycleState {
  if (record.status === 'draft') {
    return { status: 'draft', editable: true };
  }
  if (record.status === 'staging') {
    return { status: 'staging', editable: false, promotedAt: record.updatedAt };
  }
  return {
    status: 'production',
    editable: false,
    promotedAt: record.updatedAt,
    approvedBy: asUserId(record.createdBy),
  };
}

@Injectable()
export class AgentsService {
  private readonly policyEngine = new PolicyEngine();
  private readonly observability = new Observability();
  private readonly evaluationRunner = new EvaluationRunner();

  constructor(
    private readonly agentsStore: AgentsStore,
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    @Optional() private readonly auditService?: AuditService
  ) {}

  private getJwtSecret(): string {
    const secret = process.env['JWT_SECRET']?.trim() ?? '';
    if (secret.length === 0) {
      throw new InternalServerErrorException('JWT_SECRET is not configured');
    }
    return secret;
  }

  async createAgent(
    creator: AuthenticatedUser,
    input: CreateAgentRequestDTO
  ): Promise<AgentResponseDTO> {
    const created = await this.agentsStore.createAgentScoped({
      organizationId: creator.organizationId,
      name: input.name.trim(),
      description: input.description,
      prompt: input.prompt,
      modelConfig: input.modelConfig,
      toolPermissions: input.toolPermissions,
      scopes: [],
      budgetLimit: input.budgetLimit,
      createdBy: creator.userId,
    });

    this.observability.createSpan('agent.create', {
      agentId: asAgentId(created.id),
      organizationId: asOrganizationId(created.organizationId),
      actorType: 'user',
    });

    return toAgentResponse(created);
  }

  async listAgents(
    organizationId: string,
    query: ListAgentsQueryDTO = { page: 1, limit: 20 }
  ): Promise<PaginatedAgentsResponseDTO> {
    const result = await this.agentsStore.listAgentsPagedScoped(organizationId, {
      page: query.page,
      limit: query.limit,
      status: query.status,
      search: query.search,
    });

    const totalPages = result.total === 0 ? 0 : Math.ceil(result.total / query.limit);

    return {
      organizationId,
      items: result.items.map(toAgentResponse),
      pagination: {
        page: query.page,
        limit: query.limit,
        total: result.total,
        totalPages,
        hasNext: query.page < totalPages,
      },
    };
  }

  async getAgent(organizationId: string, agentId: string): Promise<AgentDetailsResponseDTO> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const [record, toolPermissionDetails] = await Promise.all([
      this.agentsStore.findAgentByIdScoped(organizationId, validId),
      this.agentsStore.listAgentToolPermissionsScoped(organizationId, validId),
    ]);

    if (record === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    return {
      ...toAgentResponse(record),
      toolPermissionDetails: toolPermissionDetails.map(toAgentToolPermissionResponse),
    };
  }

  async updateAgent(
    actor: AuthenticatedUser,
    agentId: string,
    patch: UpdateAgentRequestDTO
  ): Promise<AgentResponseDTO> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const existing = await this.agentsStore.findAgentByIdScoped(actor.organizationId, validId);
    if (existing === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    if (existing.status !== 'draft') {
      throw new ConflictException(
        `Agent "${existing.name}" is in "${existing.status}" status; only draft agents can be edited freely`
      );
    }

    const updated = await this.agentsStore.updateDraftAgentScoped({
      organizationId: actor.organizationId,
      agentId: validId,
      updatedBy: actor.userId,
      name: patch.name?.trim(),
      description: patch.description,
      prompt: patch.prompt,
      modelConfig: patch.modelConfig,
      toolPermissions: patch.toolPermissions,
      budgetLimit: patch.budgetLimit,
    });

    if (updated === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    this.observability.createSpan('agent.update', {
      agentId: asAgentId(validId),
      organizationId: asOrganizationId(actor.organizationId),
      actorType: 'user',
    });

    return toAgentResponse(updated);
  }

  async evaluateAgent(
    actor: AuthenticatedUser,
    agentId: string,
    input: EvaluateAgentRequestDTO
  ): Promise<AgentResponseDTO> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const existing = await this.agentsStore.findAgentByIdScoped(actor.organizationId, validId);
    if (existing === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    let computedPassRate = input.passRate;
    if (input.cases !== undefined && input.cases.length > 0) {
      const domainCases: readonly EvaluationCase[] = input.cases.map((c) => ({
        id: c.id,
        organizationId: asOrganizationId(actor.organizationId),
        workflowId: c.workflowId,
        input: c.input,
        expectedOutput: c.expectedOutput,
        expectedTools: c.expectedTools,
        riskLevel: c.riskLevel,
        tags: c.tags,
      }));
      const results = this.evaluationRunner.run(domainCases);
      const passedCount = results.filter((r) => r.passed).length;
      computedPassRate = results.length > 0 ? passedCount / results.length : 0;
    }

    const passRate = computedPassRate ?? existing.evaluationSummary.passRate ?? 0;
    const promptInjectionPassed =
      input.promptInjectionPassed ?? existing.evaluationSummary.promptInjectionPassed ?? false;
    const nextSummaryInput: AgentEvaluationMetrics = {
      passRate,
      promptInjectionPassed,
      unitTestsPassed: input.unitTestsPassed ?? existing.evaluationSummary.unitTestsPassed,
      integrationTestsPassed:
        input.integrationTestsPassed ?? existing.evaluationSummary.integrationTestsPassed,
      authorizationTestsPassed:
        input.authorizationTestsPassed ?? existing.evaluationSummary.authorizationTestsPassed,
      toolPermissionsVerified:
        input.toolPermissionsVerified ?? existing.evaluationSummary.toolPermissionsVerified,
      approvalPolicyConfigured:
        input.approvalPolicyConfigured ?? existing.evaluationSummary.approvalPolicyConfigured,
      rollbackConfigured: input.rollbackConfigured ?? existing.evaluationSummary.rollbackConfigured,
      observabilityConfigured:
        input.observabilityConfigured ?? existing.evaluationSummary.observabilityConfigured,
      riskLevel: input.riskLevel ?? existing.evaluationSummary.riskLevel,
    };

    const previewScorecard = computeAgentReadinessScorecard({
      status: existing.status,
      budgetLimit: existing.budgetLimit,
      modelConfig: existing.modelConfig,
      evaluationSummary: nextSummaryInput,
    });

    const summary: AgentEvaluationMetrics = {
      ...nextSummaryInput,
      readinessScore: previewScorecard.readinessScore,
    };

    const updated = await this.agentsStore.updateEvaluationSummaryScoped(
      actor.organizationId,
      validId,
      summary
    );
    if (updated === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    this.observability.createSpan('agent.evaluate', {
      agentId: asAgentId(validId),
      organizationId: asOrganizationId(actor.organizationId),
      actorType: 'user',
    });

    return toAgentResponse(updated);
  }

  async promoteAgent(
    actor: AuthenticatedUser,
    agentId: string,
    input: PromoteAgentRequestDTO
  ): Promise<AgentResponseDTO> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const existing = await this.agentsStore.findAgentByIdScoped(actor.organizationId, validId);
    if (existing === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    const approverId = input.approvedBy ?? actor.userId;
    const transition = transitionAgentStatus(toLifecycleState(existing), input.targetStatus, {
      timestamp: new Date(),
      approvedBy: asUserId(approverId),
    });
    if (!transition.ok) {
      throw new BadRequestException(transition.reason);
    }

    if (input.targetStatus === 'staging' || input.targetStatus === 'production') {
      const scorecard = computeAgentReadinessScorecard({
        status: existing.status,
        budgetLimit: existing.budgetLimit,
        modelConfig: existing.modelConfig,
        evaluationSummary: existing.evaluationSummary,
      });
      if (!scorecard.evaluationPassed || scorecard.blockers.length > 0) {
        throw new BadRequestException(
          `Promotion to "${input.targetStatus}" blocked until readiness scorecard passes (${scorecard.readinessScore}/100): ${scorecard.blockers.join('; ')}`
        );
      }
    }

    if (input.targetStatus === 'production') {
      const approverPerms = await this.usersService.getUserPermissions(
        actor.organizationId,
        approverId
      );
      if (!approverPerms.permissions.includes('executions:approve')) {
        throw new ForbiddenException(
          'Promoting an agent to "production" requires an approver with executions:approve permission'
        );
      }
    }

    const nextVersion = existing.version + 1;
    const promoted = await this.agentsStore.promoteAgentScoped({
      organizationId: actor.organizationId,
      agentId: validId,
      targetStatus: input.targetStatus,
      nextVersion,
      actorUserId: actor.userId,
    });
    if (promoted === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    const versions = await this.agentsStore.listAgentVersionsScoped(actor.organizationId, validId);
    const previousSnapshot = versions.find((v) => v.versionNumber === existing.version);
    const releaseNotes = computeAgentReleaseNotes({
      previous:
        previousSnapshot !== undefined
          ? {
              prompt: previousSnapshot.prompt,
              modelConfig: previousSnapshot.modelConfig,
              toolPermissions: previousSnapshot.toolPermissions,
            }
          : {
              prompt: existing.prompt,
              modelConfig: existing.modelConfig,
              toolPermissions: existing.toolPermissions,
            },
      current: {
        prompt: promoted.prompt,
        modelConfig: promoted.modelConfig,
        toolPermissions: promoted.toolPermissions,
      },
      customSummary: input.releaseNotesSummary,
    });

    const reason =
      input.comment ?? `Promoted agent from "${existing.status}" to "${input.targetStatus}"`;
    await this.agentsStore.createReleaseScoped({
      organizationId: actor.organizationId,
      agentId: validId,
      fromStatus: existing.status,
      toStatus: input.targetStatus,
      versionNumber: promoted.version,
      previousVersionNumber: existing.version,
      canaryPercentage: input.canaryPercentage ?? 0,
      canaryDurationMinutes: input.canaryDurationMinutes ?? 60,
      releaseNotes,
      reason,
      promotedBy: actor.userId,
      approvedBy: input.targetStatus === 'production' ? approverId : null,
      isRollback: false,
    });

    await this.auditService?.recordSecurityEvent({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action:
        input.targetStatus === 'production'
          ? 'AGENT_PROMOTED_TO_PRODUCTION'
          : 'AGENT_PROMOTED_TO_STAGING',
      resource: `agents/${validId}`,
      requiredPermission:
        input.targetStatus === 'production' ? 'executions:approve' : 'agents:write',
      outcome: 'allowed',
      reason,
      ipAddress: null,
    });

    this.observability.createSpan('agent.promote', {
      agentId: asAgentId(validId),
      organizationId: asOrganizationId(actor.organizationId),
      actorType: 'user',
    });

    return toAgentResponse(promoted);
  }

  async promoteToStaging(
    actor: AuthenticatedUser,
    agentId: string,
    input: PromoteToStagingRequestDTO
  ): Promise<{ readonly agent: AgentResponseDTO; readonly release: AgentReleaseResponseDTO }> {
    const agent = await this.promoteAgent(actor, agentId, {
      targetStatus: 'staging',
      comment: input.comment,
      canaryPercentage: 0,
      canaryDurationMinutes: 60,
      releaseNotesSummary: input.releaseNotesSummary,
    });
    const releases = await this.listReleases(actor.organizationId, agentId);
    const latest = releases[0];
    if (latest === undefined) {
      throw new InternalServerErrorException('Release record missing after staging promotion');
    }
    return { agent, release: latest };
  }

  async promoteToProduction(
    actor: AuthenticatedUser,
    agentId: string,
    input: PromoteToProductionRequestDTO
  ): Promise<{ readonly agent: AgentResponseDTO; readonly release: AgentReleaseResponseDTO }> {
    const agent = await this.promoteAgent(actor, agentId, {
      targetStatus: 'production',
      approvedBy: input.approvedBy,
      comment: input.comment,
      canaryPercentage: input.canaryPercentage ?? 10,
      canaryDurationMinutes: input.canaryDurationMinutes ?? 60,
      releaseNotesSummary: input.releaseNotesSummary,
    });
    const releases = await this.listReleases(actor.organizationId, agentId);
    const latest = releases[0];
    if (latest === undefined) {
      throw new InternalServerErrorException('Release record missing after production promotion');
    }
    return { agent, release: latest };
  }

  async listReleases(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentReleaseResponseDTO[]> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const existing = await this.agentsStore.findAgentByIdScoped(organizationId, validId);
    if (existing === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }
    const rows = await this.agentsStore.listReleasesScoped(organizationId, validId);
    return rows.map((row: AgentReleaseRecord) => ({
      id: row.id,
      organizationId: row.organizationId,
      agentId: row.agentId,
      fromStatus: row.fromStatus,
      toStatus: row.toStatus,
      versionNumber: row.versionNumber,
      previousVersionNumber: row.previousVersionNumber,
      canaryPercentage: row.canaryPercentage,
      canaryDurationMinutes: row.canaryDurationMinutes,
      releaseNotes: {
        ...row.releaseNotes,
        toolsAdded: [...row.releaseNotes.toolsAdded],
        toolsRemoved: [...row.releaseNotes.toolsRemoved],
      },
      reason: row.reason,
      promotedBy: row.promotedBy,
      approvedBy: row.approvedBy,
      isRollback: row.isRollback,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  private toAgentVersionResponse(v: AgentVersionSnapshotRecord): AgentVersionResponseDTO {
    return {
      id: v.id,
      organizationId: v.organizationId,
      agentId: v.agentId,
      versionNumber: v.versionNumber,
      status: v.status,
      prompt: v.prompt,
      modelConfig: v.modelConfig,
      toolPermissions: [...v.toolPermissions],
      budgetLimit: v.budgetLimit,
      evaluationSummary: { ...v.evaluationSummary },
      createdBy: v.createdBy,
      createdAt: v.createdAt.toISOString(),
    };
  }

  private resolveVersionMatch(
    versions: readonly AgentVersionSnapshotRecord[],
    idOrNumber: string
  ): AgentVersionSnapshotRecord | undefined {
    const trimmed = idOrNumber.trim();
    const byId = versions.find((v) => v.id === trimmed);
    if (byId !== undefined) return byId;
    if (/^\d+$/.test(trimmed)) {
      const num = Number.parseInt(trimmed, 10);
      return versions.find((v) => v.versionNumber === num);
    }
    return undefined;
  }

  async listVersions(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentVersionResponseDTO[]> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const existing = await this.agentsStore.findAgentByIdScoped(organizationId, validId);
    if (existing === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }
    const versions = await this.agentsStore.listAgentVersionsScoped(organizationId, validId);
    return versions.map((v) => this.toAgentVersionResponse(v));
  }

  async diffVersions(params: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly from: string;
    readonly to: string;
  }): Promise<AgentVersionDiffResponseDTO> {
    const validId = validateUuidOrThrow(params.agentId, 'Agent identifier');
    const existing = await this.agentsStore.findAgentByIdScoped(params.organizationId, validId);
    if (existing === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }
    const versions = await this.agentsStore.listAgentVersionsScoped(params.organizationId, validId);
    const fromVer = this.resolveVersionMatch(versions, params.from);
    const toVer = this.resolveVersionMatch(versions, params.to);
    if (fromVer === undefined || toVer === undefined) {
      throw new NotFoundException(
        `Version "${fromVer === undefined ? params.from : params.to}" not found for agent "${validId}"`
      );
    }

    const diff = computeAgentReleaseNotes({
      previous: {
        prompt: fromVer.prompt,
        modelConfig: fromVer.modelConfig,
        toolPermissions: fromVer.toolPermissions,
      },
      current: {
        prompt: toVer.prompt,
        modelConfig: toVer.modelConfig,
        toolPermissions: toVer.toolPermissions,
      },
    });

    return {
      agentId: validId,
      fromVersionNumber: fromVer.versionNumber,
      toVersionNumber: toVer.versionNumber,
      diff: {
        ...diff,
        toolsAdded: [...diff.toolsAdded],
        toolsRemoved: [...diff.toolsRemoved],
      },
      budgetLimitChanged: fromVer.budgetLimit !== toVer.budgetLimit,
      previousBudgetLimit: fromVer.budgetLimit,
      nextBudgetLimit: toVer.budgetLimit,
    };
  }

  async rollbackAgent(
    actor: AuthenticatedUser,
    agentId: string,
    versionIdOrNumber: string,
    dto: RollbackAgentRequestDTO
  ): Promise<RollbackAgentResponseDTO> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const existing = await this.agentsStore.findAgentByIdScoped(actor.organizationId, validId);
    if (existing === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    const versions = await this.agentsStore.listAgentVersionsScoped(actor.organizationId, validId);
    const targetVersion = this.resolveVersionMatch(versions, versionIdOrNumber);
    if (targetVersion === undefined) {
      throw new NotFoundException(
        `Target version "${versionIdOrNumber}" not found for agent "${validId}"`
      );
    }

    const nextVersionNumber = existing.version + 1;
    const rolledBack = await this.agentsStore.rollbackToVersionScoped({
      organizationId: actor.organizationId,
      agentId: validId,
      targetVersion,
      nextVersion: nextVersionNumber,
      actorUserId: actor.userId,
    });
    if (rolledBack === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    const releaseNotes = computeAgentReleaseNotes({
      previous: {
        prompt: existing.prompt,
        modelConfig: existing.modelConfig,
        toolPermissions: existing.toolPermissions,
      },
      current: {
        prompt: rolledBack.agent.prompt,
        modelConfig: rolledBack.agent.modelConfig,
        toolPermissions: rolledBack.agent.toolPermissions,
      },
      customSummary: `Rollback from v${existing.version} to configuration of v${targetVersion.versionNumber}: ${dto.reason}`,
    });

    const release = await this.agentsStore.createReleaseScoped({
      organizationId: actor.organizationId,
      agentId: validId,
      fromStatus: existing.status,
      toStatus: rolledBack.agent.status,
      versionNumber: rolledBack.createdVersion.versionNumber,
      previousVersionNumber: existing.version,
      canaryPercentage: 0,
      canaryDurationMinutes: 60,
      releaseNotes,
      reason: dto.reason,
      promotedBy: actor.userId,
      approvedBy: actor.userId,
      isRollback: true,
    });

    const executionContextId = crypto.randomUUID();
    const idempotencyKeyPrefix = `rollback-${validId.slice(0, 8)}-v${rolledBack.createdVersion.versionNumber}-${executionContextId.slice(0, 8)}`;
    const regeneratedIdempotencyKeys = ['triage', 'investigate', 'remediate'].map(
      (step) => `${idempotencyKeyPrefix}:${step}:${crypto.randomUUID().slice(0, 8)}`
    );

    await this.auditService?.recordSecurityEvent({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'AGENT_VERSION_ROLLED_BACK',
      resource: `agents/${validId}/versions/${targetVersion.versionNumber}`,
      requiredPermission: 'agents:write',
      outcome: 'allowed',
      reason: `Rolled back agent to v${targetVersion.versionNumber} snapshot (new immutable v${rolledBack.createdVersion.versionNumber}): ${dto.reason}`,
      ipAddress: null,
    });

    this.observability.createSpan('agent.rollback', {
      agentId: asAgentId(validId),
      organizationId: asOrganizationId(actor.organizationId),
      actorType: 'user',
    });

    return {
      agent: toAgentResponse(rolledBack.agent),
      restoredFromVersionNumber: targetVersion.versionNumber,
      createdVersion: this.toAgentVersionResponse(rolledBack.createdVersion),
      release: {
        id: release.id,
        organizationId: release.organizationId,
        agentId: release.agentId,
        fromStatus: release.fromStatus,
        toStatus: release.toStatus,
        versionNumber: release.versionNumber,
        previousVersionNumber: release.previousVersionNumber,
        canaryPercentage: release.canaryPercentage,
        canaryDurationMinutes: release.canaryDurationMinutes,
        releaseNotes: {
          ...release.releaseNotes,
          toolsAdded: [...release.releaseNotes.toolsAdded],
          toolsRemoved: [...release.releaseNotes.toolsRemoved],
        },
        reason: release.reason,
        promotedBy: release.promotedBy,
        approvedBy: release.approvedBy,
        isRollback: release.isRollback,
        createdAt: release.createdAt.toISOString(),
      },
      newExecutionContext: {
        executionContextId,
        idempotencyKeyPrefix,
        agentVersionNumber: rolledBack.createdVersion.versionNumber,
        regeneratedIdempotencyKeys,
        createdAt: new Date().toISOString(),
      },
    };
  }

  async getReadinessScorecard(
    organizationId: string,
    agentId: string
  ): Promise<AgentReadinessScorecard> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const existing = await this.agentsStore.findAgentByIdScoped(organizationId, validId);
    if (existing === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    return computeAgentReadinessScorecard({
      status: existing.status,
      budgetLimit: existing.budgetLimit,
      modelConfig: existing.modelConfig,
      evaluationSummary: existing.evaluationSummary,
    });
  }

  async deleteAgent(
    organizationId: string,
    agentId: string
  ): Promise<{ readonly deleted: boolean; readonly id: string; readonly organizationId: string }> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const deleted = await this.agentsStore.softDeleteAgentScoped(organizationId, validId);
    if (deleted === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    this.observability.createSpan('agent.delete', {
      agentId: asAgentId(deleted.id),
      organizationId: asOrganizationId(deleted.organizationId),
      actorType: 'user',
    });

    return {
      deleted: true,
      id: deleted.id,
      organizationId: deleted.organizationId,
    };
  }

  async setToolPermissions(
    actor: AuthenticatedUser,
    agentId: string,
    toolPermissions: readonly string[]
  ): Promise<readonly AgentToolPermissionResponseDTO[]> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const updated = await this.agentsStore.setAgentToolPermissionsScoped({
      organizationId: actor.organizationId,
      agentId: validId,
      grantedBy: actor.userId,
      toolPermissions,
    });

    if (updated === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    this.observability.createSpan('agent.tool_permissions.update', {
      agentId: asAgentId(validId),
      organizationId: asOrganizationId(actor.organizationId),
      actorType: 'user',
    });

    return updated.map(toAgentToolPermissionResponse);
  }

  async listToolPermissions(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentToolPermissionResponseDTO[]> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const agent = await this.agentsStore.findAgentByIdScoped(organizationId, validId);
    if (agent === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    const perms = await this.agentsStore.listAgentToolPermissionsScoped(organizationId, validId);
    return perms.map(toAgentToolPermissionResponse);
  }

  async issueCredential(
    creator: AuthenticatedUser,
    agentId: string,
    input: CreateAgentCredentialRequestDTO
  ): Promise<AgentCredentialCreatedResponseDTO> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const scopeDecision = this.policyEngine.assertValidAgentScopes(input.scopes);
    if (!scopeDecision.allowed) {
      throw new ForbiddenException(scopeDecision.reason);
    }

    const agent = await this.agentsStore.findAgentByIdScoped(creator.organizationId, validId);
    if (agent === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    const ttlSeconds = input.ttlSeconds ?? DEFAULT_AGENT_CREDENTIAL_TTL_SECONDS;
    const credentialId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const dedupedScopes = Array.from(new Set(input.scopes));

    const payload: AgentCredentialTokenPayload = {
      sub: agent.id,
      orgId: agent.organizationId,
      credentialId,
      scopes: dedupedScopes,
      toolPermissions: agent.toolPermissions,
      type: 'agent',
      jti: crypto.randomUUID(),
    };

    const token = await this.jwtService.signAsync(payload, {
      secret: this.getJwtSecret(),
      algorithm: 'HS256',
      expiresIn: ttlSeconds,
    });

    const record = await this.agentsStore.createAgentCredentialScoped({
      id: credentialId,
      organizationId: agent.organizationId,
      agentId: agent.id,
      tokenHash: hashAgentCredentialToken(token),
      scopes: dedupedScopes,
      expiresAt,
      createdBy: creator.userId,
    });

    this.observability.createSpan('agent.credential.issue', {
      agentId: asAgentId(agent.id),
      organizationId: asOrganizationId(agent.organizationId),
      credentialId: asAgentCredentialId(record.id),
      actorType: 'user',
    });

    return {
      ...toAgentCredentialResponse(record),
      token,
      tokenType: 'Bearer',
      expiresIn: ttlSeconds,
    };
  }

  async listCredentials(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentCredentialResponseDTO[]> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const agent = await this.agentsStore.findAgentByIdScoped(organizationId, validId);
    if (agent === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    const records = await this.agentsStore.listAgentCredentialsScoped(organizationId, validId);
    return records.map(toAgentCredentialResponse);
  }

  async revokeCredential(
    organizationId: string,
    agentId: string,
    credentialId: string
  ): Promise<AgentCredentialResponseDTO> {
    const validAgentId = validateUuidOrThrow(agentId, 'Agent identifier');
    const validCredId = validateUuidOrThrow(credentialId, 'Credential identifier');

    const revoked = await this.agentsStore.revokeAgentCredentialScoped(
      organizationId,
      validAgentId,
      validCredId
    );
    if (revoked === undefined) {
      throw new NotFoundException(`Agent credential "${validCredId}" not found`);
    }

    return toAgentCredentialResponse(revoked);
  }

  isAgentTokenHint(token: string): boolean {
    const decoded = this.jwtService.decode(token) as { readonly type?: unknown } | null;
    return decoded !== null && typeof decoded === 'object' && decoded.type === 'agent';
  }

  async verifyAgentCredential(token: string): Promise<AgentIdentityContext> {
    let payload: AgentCredentialTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<AgentCredentialTokenPayload>(token, {
        secret: this.getJwtSecret(),
        algorithms: ['HS256'],
      });
    } catch {
      throw new UnauthorizedException('Agent credential is invalid or expired');
    }

    if (payload.type !== 'agent' || typeof payload.sub !== 'string') {
      throw new UnauthorizedException('Invalid agent credential token type');
    }

    const scopeCheck = this.policyEngine.assertValidAgentScopes(payload.scopes);
    if (!scopeCheck.allowed) {
      throw new ForbiddenException(scopeCheck.reason);
    }

    const record = await this.agentsStore.findAgentCredentialByTokenHash(
      hashAgentCredentialToken(token)
    );
    if (record === undefined) {
      throw new UnauthorizedException('Agent credential record not found');
    }

    if (record.revokedAt !== null) {
      throw new UnauthorizedException('Agent credential has been revoked');
    }

    if (record.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('Agent credential has expired');
    }

    const agent = await this.agentsStore.findAgentByIdScoped(record.organizationId, record.agentId);
    if (agent === undefined) {
      throw new UnauthorizedException('Agent identity is inactive or deleted');
    }

    return {
      agentId: asAgentId(agent.id),
      organizationId: asOrganizationId(agent.organizationId),
      credentialId: asAgentCredentialId(record.id),
      scopes: record.scopes,
      toolPermissions: agent.toolPermissions,
    };
  }

  async evaluateToolAccess(params: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly toolName: string;
    readonly actorAgentId?: string | undefined;
    readonly targetAgentId?: string | undefined;
    readonly credentialId?: string | undefined;
  }): Promise<AgentToolCheckResponseDTO> {
    const validAgentId = validateUuidOrThrow(params.agentId, 'Agent identifier');
    const agent = await this.agentsStore.findAgentByIdScoped(params.organizationId, validAgentId);
    if (agent === undefined) {
      throw new NotFoundException(`Agent "${validAgentId}" not found in active organization`);
    }

    const effectiveTargetAgentId = params.targetAgentId ?? validAgentId;
    const { result: decision, span } = await this.observability.withAgentSpan(
      'agent.tool.access_check',
      {
        agentId: asAgentId(validAgentId),
        organizationId: asOrganizationId(params.organizationId),
        credentialId:
          params.credentialId !== undefined ? asAgentCredentialId(params.credentialId) : undefined,
        actorType: params.actorAgentId !== undefined ? 'agent' : 'user',
      },
      () =>
        this.policyEngine.evaluateAgentToolAccess({
          agentId: effectiveTargetAgentId,
          organizationId: params.organizationId,
          actorAgentId: params.actorAgentId,
          toolName: params.toolName,
          toolPermissions: agent.toolPermissions,
        })
    );

    if (!decision.allowed) {
      throw new ForbiddenException(decision.reason);
    }

    return {
      allowed: true,
      agentId: agent.id,
      organizationId: agent.organizationId,
      toolName: params.toolName,
      reason: decision.reason ?? `Tool "${params.toolName}" permitted`,
      traceSpanId: span.id,
    };
  }
}
