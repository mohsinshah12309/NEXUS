/**
 * @nexus/api - Agents Persistence Abstraction
 * Phase 13 & Phase 14: Agent CRUD, pagination/filtering, tool permissions, and lifecycle promotion
 */

import type {
  AgentEvaluationMetrics,
  AgentReleaseNotes,
  AgentStatus,
  ModelConfig,
} from '@nexus/shared';

export interface AgentRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly description: string;
  readonly prompt: string;
  readonly status: AgentStatus;
  readonly version: number;
  readonly modelConfig: ModelConfig;
  readonly toolPermissions: readonly string[];
  readonly scopes: readonly string[];
  readonly budgetLimit: number;
  readonly evaluationSummary: AgentEvaluationMetrics;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt: Date | null;
}

export interface AgentToolPermissionRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly agentId: string;
  readonly toolName: string;
  readonly allowed: boolean;
  readonly grantedBy: string;
  readonly grantedAt: Date;
}

export interface AgentCredentialRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly agentId: string;
  readonly tokenHash: string;
  readonly scopes: readonly string[];
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  readonly createdBy: string;
  readonly createdAt: Date;
}

export interface AgentReleaseRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly agentId: string;
  readonly fromStatus: AgentStatus;
  readonly toStatus: AgentStatus;
  readonly versionNumber: number;
  readonly previousVersionNumber: number | null;
  readonly canaryPercentage: number;
  readonly canaryDurationMinutes: number;
  readonly releaseNotes: AgentReleaseNotes;
  readonly reason: string;
  readonly promotedBy: string;
  readonly approvedBy: string | null;
  readonly isRollback: boolean;
  readonly createdAt: Date;
}

export interface AgentVersionSnapshotRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly agentId: string;
  readonly versionNumber: number;
  readonly status: AgentStatus;
  readonly prompt: string;
  readonly modelConfig: ModelConfig;
  readonly toolPermissions: readonly string[];
  readonly budgetLimit: number;
  readonly evaluationSummary: AgentEvaluationMetrics;
  readonly createdBy: string;
  readonly createdAt: Date;
}

export interface CreateAgentReleaseInput {
  readonly organizationId: string;
  readonly agentId: string;
  readonly fromStatus: AgentStatus;
  readonly toStatus: AgentStatus;
  readonly versionNumber: number;
  readonly previousVersionNumber?: number | null | undefined;
  readonly canaryPercentage: number;
  readonly canaryDurationMinutes: number;
  readonly releaseNotes: AgentReleaseNotes;
  readonly reason: string;
  readonly promotedBy: string;
  readonly approvedBy?: string | null | undefined;
  readonly isRollback?: boolean | undefined;
}

export interface CreateAgentRecordInput {
  readonly organizationId: string;
  readonly name: string;
  readonly description: string;
  readonly prompt?: string | undefined;
  readonly modelConfig: ModelConfig;
  readonly toolPermissions: readonly string[];
  readonly scopes?: readonly string[] | undefined;
  readonly budgetLimit: number;
  readonly createdBy: string;
}

export interface ListAgentsFilter {
  readonly page: number;
  readonly limit: number;
  readonly status?: AgentStatus | undefined;
  readonly search?: string | undefined;
}

export interface PagedAgentsResult {
  readonly items: readonly AgentRecord[];
  readonly total: number;
}

export interface UpdateDraftAgentInput {
  readonly organizationId: string;
  readonly agentId: string;
  readonly updatedBy: string;
  readonly name?: string | undefined;
  readonly description?: string | undefined;
  readonly prompt?: string | undefined;
  readonly modelConfig?: ModelConfig | undefined;
  readonly toolPermissions?: readonly string[] | undefined;
  readonly budgetLimit?: number | undefined;
}

export interface CreateAgentCredentialRecordInput {
  readonly id: string;
  readonly organizationId: string;
  readonly agentId: string;
  readonly tokenHash: string;
  readonly scopes: readonly string[];
  readonly expiresAt: Date;
  readonly createdBy: string;
}

export abstract class AgentsStore {
  abstract createAgentScoped(input: CreateAgentRecordInput): Promise<AgentRecord>;

  abstract listAgentsPagedScoped(
    organizationId: string,
    filter: ListAgentsFilter
  ): Promise<PagedAgentsResult>;

  abstract findAgentByIdScoped(
    organizationId: string,
    agentId: string
  ): Promise<AgentRecord | undefined>;

  abstract updateDraftAgentScoped(input: UpdateDraftAgentInput): Promise<AgentRecord | undefined>;

  abstract updateEvaluationSummaryScoped(
    organizationId: string,
    agentId: string,
    evaluationSummary: AgentEvaluationMetrics
  ): Promise<AgentRecord | undefined>;

  abstract promoteAgentScoped(input: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly targetStatus: AgentStatus;
    readonly nextVersion: number;
    readonly actorUserId: string;
  }): Promise<AgentRecord | undefined>;

  abstract softDeleteAgentScoped(
    organizationId: string,
    agentId: string
  ): Promise<AgentRecord | undefined>;

  abstract setAgentToolPermissionsScoped(input: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly grantedBy: string;
    readonly toolPermissions: readonly string[];
  }): Promise<readonly AgentToolPermissionRecord[] | undefined>;

  abstract listAgentToolPermissionsScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentToolPermissionRecord[]>;

  abstract createAgentCredentialScoped(
    input: CreateAgentCredentialRecordInput
  ): Promise<AgentCredentialRecord>;

  abstract findAgentCredentialByTokenHash(
    tokenHash: string
  ): Promise<AgentCredentialRecord | undefined>;

  abstract listAgentCredentialsScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentCredentialRecord[]>;

  abstract revokeAgentCredentialScoped(
    organizationId: string,
    agentId: string,
    credentialId: string
  ): Promise<AgentCredentialRecord | undefined>;

  abstract createReleaseScoped(input: CreateAgentReleaseInput): Promise<AgentReleaseRecord>;

  abstract listReleasesScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentReleaseRecord[]>;

  abstract listAgentVersionsScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentVersionSnapshotRecord[]>;

  abstract rollbackToVersionScoped(input: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly targetVersion: AgentVersionSnapshotRecord;
    readonly nextVersion: number;
    readonly actorUserId: string;
  }): Promise<
    | {
        readonly agent: AgentRecord;
        readonly createdVersion: AgentVersionSnapshotRecord;
      }
    | undefined
  >;
}
