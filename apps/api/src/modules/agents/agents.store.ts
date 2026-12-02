/**
 * @nexus/api - Agents Persistence Abstraction
 * Phase 13: Agent identity, explicit tool permissions, and short-lived scoped credentials
 */

import type { AgentStatus, ModelConfig } from '@nexus/shared';

export interface AgentRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly description: string;
  readonly status: AgentStatus;
  readonly version: number;
  readonly modelConfig: ModelConfig;
  readonly toolPermissions: readonly string[];
  readonly scopes: readonly string[];
  readonly budgetLimit: number;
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

export interface CreateAgentRecordInput {
  readonly organizationId: string;
  readonly name: string;
  readonly description: string;
  readonly modelConfig: ModelConfig;
  readonly toolPermissions: readonly string[];
  readonly scopes?: readonly string[] | undefined;
  readonly budgetLimit: number;
  readonly createdBy: string;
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

  abstract listAgentsScoped(organizationId: string): Promise<readonly AgentRecord[]>;

  abstract findAgentByIdScoped(
    organizationId: string,
    agentId: string
  ): Promise<AgentRecord | undefined>;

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
}
