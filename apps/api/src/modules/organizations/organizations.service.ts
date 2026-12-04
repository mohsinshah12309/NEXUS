/**
 * @nexus/api - Organizations Multi-Tenancy Service
 * Phase 11: Tenant-isolated organization management, settings, and email invitations
 */

import crypto from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  type CreateOrganizationRequestDTO,
  type InviteMemberRequestDTO,
  type OrganizationInviteCreatedResponseDTO,
  type OrganizationInviteResponseDTO,
  type OrganizationMemberResponseDTO,
  type OrganizationResponseDTO,
  type UpdateOrganizationSettingsRequestDTO,
} from '@nexus/contracts';
import { PolicyEngine } from '@nexus/policy-engine';
import type { AuthenticatedUser, OrganizationSettings } from '@nexus/shared';

import {
  type OrganizationInviteRecord,
  type OrganizationMemberRecord,
  type OrganizationRecord,
  OrganizationsStore,
} from './organizations.store';

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function generateSlugWithSuffix(rawName: string): string {
  const base = rawName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base.length > 0 ? base : 'org'}-${suffix}`;
}

export function hashInviteToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function toOrganizationResponse(record: OrganizationRecord): OrganizationResponseDTO {
  return {
    id: record.id,
    name: record.name,
    slug: record.slug,
    plan: record.plan,
    settings: {
      ...(record.settings.monthlyBudgetUsd !== undefined
        ? { monthlyBudgetUsd: record.settings.monthlyBudgetUsd }
        : {}),
      ...(record.settings.retentionDays !== undefined
        ? { retentionDays: record.settings.retentionDays }
        : {}),
      ...(record.settings.allowedRegions !== undefined
        ? { allowedRegions: [...record.settings.allowedRegions] }
        : {}),
      ...(record.settings.idempotencyTtlSeconds !== undefined
        ? { idempotencyTtlSeconds: record.settings.idempotencyTtlSeconds }
        : {}),
    },
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function toOrganizationMemberResponse(
  record: OrganizationMemberRecord
): OrganizationMemberResponseDTO {
  return {
    id: record.id,
    organizationId: record.organizationId,
    userId: record.userId,
    email: record.email,
    role: record.role,
    isOwner: record.isOwner,
    createdAt: record.createdAt.toISOString(),
  };
}

function toOrganizationInviteResponse(
  record: OrganizationInviteRecord
): OrganizationInviteResponseDTO {
  return {
    id: record.id,
    organizationId: record.organizationId,
    email: record.email,
    role: record.role,
    invitedBy: record.invitedBy,
    status: record.status,
    expiresAt: record.expiresAt.toISOString(),
    ...(record.acceptedAt !== null ? { acceptedAt: record.acceptedAt.toISOString() } : {}),
    createdAt: record.createdAt.toISOString(),
  };
}

@Injectable()
export class OrganizationsService {
  private readonly policyEngine = new PolicyEngine();

  constructor(private readonly organizationsStore: OrganizationsStore) {}

  private assertTenantAccess(
    actorOrganizationId: string,
    targetOrganizationId: string,
    action: string,
    resource: string
  ): void {
    const decision = this.policyEngine.evaluateTenantAccess({
      actorOrganizationId,
      targetOrganizationId,
      action,
      resource,
      isMemberOfTargetOrg: true,
    });

    if (!decision.allowed) {
      throw new ForbiddenException(decision.reason);
    }
  }

  async createOrganization(
    owner: AuthenticatedUser,
    input: CreateOrganizationRequestDTO
  ): Promise<OrganizationResponseDTO> {
    const slug = input.slug?.trim().toLowerCase() ?? generateSlugWithSuffix(input.name);
    const created = await this.organizationsStore.createOrganizationWithOwner({
      name: input.name.trim(),
      slug,
      plan: input.plan,
      settings: input.settings,
      ownerUserId: owner.userId,
    });

    return toOrganizationResponse(created);
  }

  async listMyOrganizations(user: AuthenticatedUser): Promise<readonly OrganizationResponseDTO[]> {
    const orgs = await this.organizationsStore.listOrganizationsForUser(user.userId);
    return orgs.map(toOrganizationResponse);
  }

  async getOrganization(
    actorOrganizationId: string,
    targetOrganizationId: string
  ): Promise<OrganizationResponseDTO> {
    this.assertTenantAccess(
      actorOrganizationId,
      targetOrganizationId,
      'GET_ORGANIZATION',
      `/organizations/${targetOrganizationId}`
    );

    const org = await this.organizationsStore.findOrganizationByIdScoped(targetOrganizationId);
    if (org === undefined) {
      throw new NotFoundException(`Organization "${targetOrganizationId}" not found`);
    }

    return toOrganizationResponse(org);
  }

  async updateSettings(
    actorOrganizationId: string,
    targetOrganizationId: string,
    patch: UpdateOrganizationSettingsRequestDTO
  ): Promise<OrganizationResponseDTO> {
    this.assertTenantAccess(
      actorOrganizationId,
      targetOrganizationId,
      'UPDATE_ORG_SETTINGS',
      `/organizations/${targetOrganizationId}/settings`
    );

    const existing = await this.organizationsStore.findOrganizationByIdScoped(targetOrganizationId);
    if (existing === undefined) {
      throw new NotFoundException(`Organization "${targetOrganizationId}" not found`);
    }

    const mergedSettings: OrganizationSettings = {
      ...existing.settings,
      ...(patch.monthlyBudgetUsd !== undefined ? { monthlyBudgetUsd: patch.monthlyBudgetUsd } : {}),
      ...(patch.retentionDays !== undefined ? { retentionDays: patch.retentionDays } : {}),
      ...(patch.allowedRegions !== undefined ? { allowedRegions: patch.allowedRegions } : {}),
      ...(patch.webhookSecret !== undefined ? { webhookSecret: patch.webhookSecret } : {}),
      ...(patch.idempotencyTtlSeconds !== undefined
        ? { idempotencyTtlSeconds: patch.idempotencyTtlSeconds }
        : {}),
    };

    const updated = await this.organizationsStore.updateSettingsScoped(
      targetOrganizationId,
      mergedSettings
    );
    if (updated === undefined) {
      throw new NotFoundException(`Organization "${targetOrganizationId}" not found`);
    }

    return toOrganizationResponse(updated);
  }

  async listMembers(
    actorOrganizationId: string,
    targetOrganizationId: string
  ): Promise<readonly OrganizationMemberResponseDTO[]> {
    this.assertTenantAccess(
      actorOrganizationId,
      targetOrganizationId,
      'LIST_ORG_MEMBERS',
      `/organizations/${targetOrganizationId}/members`
    );

    const members = await this.organizationsStore.listMembersScoped(targetOrganizationId);
    return members.map(toOrganizationMemberResponse);
  }

  async inviteMember(
    actor: AuthenticatedUser,
    targetOrganizationId: string,
    input: InviteMemberRequestDTO
  ): Promise<OrganizationInviteCreatedResponseDTO> {
    this.assertTenantAccess(
      actor.organizationId,
      targetOrganizationId,
      'INVITE_ORG_MEMBER',
      `/organizations/${targetOrganizationId}/invites`
    );

    const email = input.email.trim().toLowerCase();
    const existingMember = await this.organizationsStore.findMemberByEmailScoped(
      targetOrganizationId,
      email
    );
    if (existingMember !== undefined) {
      throw new ConflictException(`"${email}" is already a member of this organization`);
    }

    const existingInvites = await this.organizationsStore.listInvitesScoped(targetOrganizationId);
    const hasPendingInvite = existingInvites.some(
      (inv) =>
        inv.email === email && inv.status === 'pending' && inv.expiresAt.getTime() > Date.now()
    );
    if (hasPendingInvite) {
      throw new ConflictException(`A pending invitation already exists for "${email}"`);
    }

    const inviteToken = crypto.randomBytes(32).toString('hex');
    const created = await this.organizationsStore.createInviteScoped({
      organizationId: targetOrganizationId,
      email,
      role: input.role,
      invitedBy: actor.userId,
      tokenHash: hashInviteToken(inviteToken),
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    });

    return {
      ...toOrganizationInviteResponse(created),
      inviteToken,
    };
  }

  async listInvites(
    actorOrganizationId: string,
    targetOrganizationId: string
  ): Promise<readonly OrganizationInviteResponseDTO[]> {
    this.assertTenantAccess(
      actorOrganizationId,
      targetOrganizationId,
      'LIST_ORG_INVITES',
      `/organizations/${targetOrganizationId}/invites`
    );

    const invites = await this.organizationsStore.listInvitesScoped(targetOrganizationId);
    return invites.map(toOrganizationInviteResponse);
  }

  async acceptInvite(
    user: AuthenticatedUser,
    token: string
  ): Promise<OrganizationMemberResponseDTO> {
    const invite = await this.organizationsStore.findInviteByTokenHash(hashInviteToken(token));
    if (invite === undefined) {
      throw new NotFoundException('Invitation token is invalid');
    }

    if (invite.email.toLowerCase() !== user.email.trim().toLowerCase()) {
      throw new ForbiddenException('Invitation email does not match authenticated user');
    }

    if (invite.status !== 'pending') {
      throw new ConflictException(`Invitation has already been ${invite.status}`);
    }

    if (invite.expiresAt.getTime() <= Date.now()) {
      await this.organizationsStore.markInviteExpired(invite.id, invite.organizationId);
      throw new BadRequestException('Invitation token has expired');
    }

    const membership = await this.organizationsStore.acceptInviteTransaction({
      inviteId: invite.id,
      organizationId: invite.organizationId,
      userId: user.userId,
      role: invite.role,
    });

    if (membership === undefined) {
      throw new ConflictException(
        'Invitation could not be accepted because it is no longer pending'
      );
    }

    return toOrganizationMemberResponse(membership);
  }
}
