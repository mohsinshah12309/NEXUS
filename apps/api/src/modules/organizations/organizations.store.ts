/**
 * @nexus/api - Organizations Persistence Abstraction
 * Phase 11: Organization Multi-Tenancy Model
 */

import type { InviteStatus, OrganizationPlan, OrganizationSettings, RoleName } from '@nexus/shared';

export interface OrganizationRecord {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly plan: OrganizationPlan;
  readonly settings: OrganizationSettings;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface OrganizationMemberRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly email: string;
  readonly role: RoleName;
  readonly isOwner: boolean;
  readonly createdAt: Date;
}

export interface OrganizationInviteRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly email: string;
  readonly role: RoleName;
  readonly invitedBy: string;
  readonly tokenHash: string;
  readonly status: InviteStatus;
  readonly expiresAt: Date;
  readonly acceptedAt: Date | null;
  readonly createdAt: Date;
}

export interface CreateOrganizationWithOwnerInput {
  readonly name: string;
  readonly slug: string;
  readonly plan: OrganizationPlan;
  readonly settings: OrganizationSettings;
  readonly ownerUserId: string;
}

export interface CreateOrganizationInviteInput {
  readonly organizationId: string;
  readonly email: string;
  readonly role: RoleName;
  readonly invitedBy: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
}

export abstract class OrganizationsStore {
  abstract createOrganizationWithOwner(
    input: CreateOrganizationWithOwnerInput
  ): Promise<OrganizationRecord>;

  abstract listOrganizationsForUser(userId: string): Promise<readonly OrganizationRecord[]>;

  abstract findOrganizationByIdScoped(
    organizationId: string
  ): Promise<OrganizationRecord | undefined>;

  abstract updateSettingsScoped(
    organizationId: string,
    settings: OrganizationSettings
  ): Promise<OrganizationRecord | undefined>;

  abstract listMembersScoped(organizationId: string): Promise<readonly OrganizationMemberRecord[]>;

  abstract findMemberByEmailScoped(
    organizationId: string,
    email: string
  ): Promise<OrganizationMemberRecord | undefined>;

  abstract createInviteScoped(
    input: CreateOrganizationInviteInput
  ): Promise<OrganizationInviteRecord>;

  abstract listInvitesScoped(organizationId: string): Promise<readonly OrganizationInviteRecord[]>;

  abstract findInviteByTokenHash(tokenHash: string): Promise<OrganizationInviteRecord | undefined>;

  abstract markInviteExpired(inviteId: string, organizationId: string): Promise<void>;

  abstract acceptInviteTransaction(input: {
    readonly inviteId: string;
    readonly organizationId: string;
    readonly userId: string;
    readonly role: RoleName;
  }): Promise<OrganizationMemberRecord | undefined>;
}
