/**
 * @nexus/api - Agents Identity, Tool Permissions & Credential Service
 * Phase 13: Least-privilege agent identity, 1-hour credentials, tool boundaries, and OTel spans
 */

import crypto from 'node:crypto';

import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import {
  type AgentCredentialCreatedResponseDTO,
  type AgentCredentialResponseDTO,
  type AgentResponseDTO,
  type AgentToolCheckResponseDTO,
  type AgentToolPermissionResponseDTO,
  type CreateAgentCredentialRequestDTO,
  type CreateAgentRequestDTO,
  UUIDSchema,
} from '@nexus/contracts';
import { Observability } from '@nexus/observability';
import { PolicyEngine } from '@nexus/policy-engine';
import {
  type AgentIdentityContext,
  type AuthenticatedUser,
  DEFAULT_AGENT_CREDENTIAL_TTL_SECONDS,
  asAgentCredentialId,
  asAgentId,
  asOrganizationId,
} from '@nexus/shared';

import {
  type AgentCredentialRecord,
  type AgentRecord,
  type AgentToolPermissionRecord,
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
  return {
    id: record.id,
    organizationId: record.organizationId,
    name: record.name,
    description: record.description,
    status: record.status,
    version: record.version,
    modelConfig: record.modelConfig,
    toolPermissions: [...record.toolPermissions],
    budgetLimit: record.budgetLimit,
    createdBy: record.createdBy,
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

@Injectable()
export class AgentsService {
  private readonly policyEngine = new PolicyEngine();
  private readonly observability = new Observability();

  constructor(
    private readonly agentsStore: AgentsStore,
    private readonly jwtService: JwtService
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
    // Agent identity starts with zero inherited parent/admin permissions.
    const created = await this.agentsStore.createAgentScoped({
      organizationId: creator.organizationId,
      name: input.name.trim(),
      description: input.description,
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

  async listAgents(organizationId: string): Promise<readonly AgentResponseDTO[]> {
    const records = await this.agentsStore.listAgentsScoped(organizationId);
    return records.map(toAgentResponse);
  }

  async getAgent(organizationId: string, agentId: string): Promise<AgentResponseDTO> {
    const validId = validateUuidOrThrow(agentId, 'Agent identifier');
    const record = await this.agentsStore.findAgentByIdScoped(organizationId, validId);
    if (record === undefined) {
      throw new NotFoundException(`Agent "${validId}" not found in active organization`);
    }

    return toAgentResponse(record);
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
