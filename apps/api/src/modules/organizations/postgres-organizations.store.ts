/**
 * @nexus/api - Tenant-Scoped PostgreSQL Organizations Repository (Drizzle ORM)
 * Phase 11: Organization Multi-Tenancy Model
 */

import { ConflictException, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';

import {
  type OrganizationSettings,
  type RoleName,
  organizationInvites,
  organizationMembers,
  organizations,
  users,
} from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import {
  type CreateOrganizationInviteInput,
  type CreateOrganizationWithOwnerInput,
  type OrganizationInviteRecord,
  type OrganizationMemberRecord,
  type OrganizationRecord,
  OrganizationsStore,
} from './organizations.store';

const ORG_SELECT_COLUMNS = {
  id: organizations.id,
  name: organizations.name,
  slug: organizations.slug,
  plan: organizations.plan,
  settings: organizations.settings,
  createdAt: organizations.createdAt,
  updatedAt: organizations.updatedAt,
} as const;

const INVITE_SELECT_COLUMNS = {
  id: organizationInvites.id,
  organizationId: organizationInvites.organizationId,
  email: organizationInvites.email,
  role: organizationInvites.role,
  invitedBy: organizationInvites.invitedBy,
  tokenHash: organizationInvites.tokenHash,
  status: organizationInvites.status,
  expiresAt: organizationInvites.expiresAt,
  acceptedAt: organizationInvites.acceptedAt,
  createdAt: organizationInvites.createdAt,
} as const;

function isUniqueViolationError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  const record = error as { readonly code?: unknown; readonly cause?: unknown };
  if (record.code === '23505') {
    return true;
  }

  if (typeof record.cause === 'object' && record.cause !== null) {
    return (record.cause as { readonly code?: unknown }).code === '23505';
  }

  return false;
}

@Injectable()
export class PostgresOrganizationsStore
  extends TenantScopedPgRepository
  implements OrganizationsStore
{
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  async createOrganizationWithOwner(
    input: CreateOrganizationWithOwnerInput
  ): Promise<OrganizationRecord> {
    const db = this.databaseService.getDb();

    try {
      return await db.transaction(async (tx) => {
        const [createdOrg] = await tx
          .insert(organizations)
          .values({
            name: input.name,
            slug: input.slug,
            plan: input.plan,
            settings: input.settings,
          })
          .returning(ORG_SELECT_COLUMNS);

        if (createdOrg === undefined) {
          throw new Error('Failed to create organization record');
        }

        await tx.insert(organizationMembers).values({
          organizationId: createdOrg.id,
          userId: input.ownerUserId,
          role: 'admin',
          isOwner: true,
        });

        return createdOrg;
      });
    } catch (error: unknown) {
      if (isUniqueViolationError(error)) {
        throw new ConflictException(`Organization slug "${input.slug}" is already in use`);
      }
      throw error;
    }
  }

  async listOrganizationsForUser(userId: string): Promise<readonly OrganizationRecord[]> {
    const db = this.databaseService.getDb();
    return db
      .select(ORG_SELECT_COLUMNS)
      .from(organizations)
      .innerJoin(organizationMembers, eq(organizations.id, organizationMembers.organizationId))
      .where(eq(organizationMembers.userId, userId));
  }

  async findOrganizationByIdScoped(
    organizationId: string
  ): Promise<OrganizationRecord | undefined> {
    const db = this.databaseService.getDb();
    const rows = await db
      .select(ORG_SELECT_COLUMNS)
      .from(organizations)
      .where(this.scopeWhere(organizations.id, organizationId))
      .limit(1);

    return rows[0];
  }

  async updateSettingsScoped(
    organizationId: string,
    settings: OrganizationSettings
  ): Promise<OrganizationRecord | undefined> {
    const db = this.databaseService.getDb();
    const rows = await db
      .update(organizations)
      .set({
        settings,
        updatedAt: new Date(),
      })
      .where(this.scopeWhere(organizations.id, organizationId))
      .returning(ORG_SELECT_COLUMNS);

    return rows[0];
  }

  async listMembersScoped(organizationId: string): Promise<readonly OrganizationMemberRecord[]> {
    const db = this.databaseService.getDb();
    const rows = await db
      .select({
        id: organizationMembers.id,
        organizationId: organizationMembers.organizationId,
        userId: organizationMembers.userId,
        email: users.email,
        role: organizationMembers.role,
        isOwner: organizationMembers.isOwner,
        createdAt: organizationMembers.createdAt,
      })
      .from(organizationMembers)
      .innerJoin(users, eq(organizationMembers.userId, users.id))
      .where(this.scopeWhere(organizationMembers.organizationId, organizationId));

    return rows.map((row) =>
      this.assertRecordBelongsToOrg(organizationId, row, 'LIST_MEMBERS', 'organization_members')
    );
  }

  async findMemberByEmailScoped(
    organizationId: string,
    email: string
  ): Promise<OrganizationMemberRecord | undefined> {
    const db = this.databaseService.getDb();
    const normalizedEmail = email.trim().toLowerCase();
    const rows = await db
      .select({
        id: organizationMembers.id,
        organizationId: organizationMembers.organizationId,
        userId: organizationMembers.userId,
        email: users.email,
        role: organizationMembers.role,
        isOwner: organizationMembers.isOwner,
        createdAt: organizationMembers.createdAt,
      })
      .from(organizationMembers)
      .innerJoin(users, eq(organizationMembers.userId, users.id))
      .where(
        this.scopeWhere(
          organizationMembers.organizationId,
          organizationId,
          eq(users.email, normalizedEmail)
        )
      )
      .limit(1);

    const record = rows[0];
    return record !== undefined
      ? this.assertRecordBelongsToOrg(organizationId, record, 'READ_MEMBER', 'organization_members')
      : undefined;
  }

  async createInviteScoped(
    input: CreateOrganizationInviteInput
  ): Promise<OrganizationInviteRecord> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    const [created] = await db
      .insert(organizationInvites)
      .values({
        organizationId: scopedOrgId,
        email: input.email.trim().toLowerCase(),
        role: input.role,
        invitedBy: input.invitedBy,
        tokenHash: input.tokenHash,
        status: 'pending',
        expiresAt: input.expiresAt,
      })
      .returning(INVITE_SELECT_COLUMNS);

    if (created === undefined) {
      throw new Error('Failed to create organization invite');
    }

    return this.assertRecordBelongsToOrg(
      scopedOrgId,
      created,
      'CREATE_INVITE',
      'organization_invites'
    );
  }

  async listInvitesScoped(organizationId: string): Promise<readonly OrganizationInviteRecord[]> {
    const db = this.databaseService.getDb();
    const rows = await db
      .select(INVITE_SELECT_COLUMNS)
      .from(organizationInvites)
      .where(this.scopeWhere(organizationInvites.organizationId, organizationId));

    return rows.map((row) =>
      this.assertRecordBelongsToOrg(organizationId, row, 'LIST_INVITES', 'organization_invites')
    );
  }

  async findInviteByTokenHash(tokenHash: string): Promise<OrganizationInviteRecord | undefined> {
    const db = this.databaseService.getDb();
    const rows = await db
      .select(INVITE_SELECT_COLUMNS)
      .from(organizationInvites)
      .where(eq(organizationInvites.tokenHash, tokenHash))
      .limit(1);

    return rows[0];
  }

  async markInviteExpired(inviteId: string, organizationId: string): Promise<void> {
    const db = this.databaseService.getDb();
    await db
      .update(organizationInvites)
      .set({ status: 'expired' })
      .where(
        this.scopeWhere(
          organizationInvites.organizationId,
          organizationId,
          eq(organizationInvites.id, inviteId),
          eq(organizationInvites.status, 'pending')
        )
      );
  }

  async acceptInviteTransaction(input: {
    readonly inviteId: string;
    readonly organizationId: string;
    readonly userId: string;
    readonly role: RoleName;
  }): Promise<OrganizationMemberRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    return db.transaction(async (tx) => {
      const [acceptedInvite] = await tx
        .update(organizationInvites)
        .set({
          status: 'accepted',
          acceptedAt: new Date(),
        })
        .where(
          and(
            eq(organizationInvites.id, input.inviteId),
            eq(organizationInvites.organizationId, scopedOrgId),
            eq(organizationInvites.status, 'pending')
          )
        )
        .returning(INVITE_SELECT_COLUMNS);

      if (acceptedInvite === undefined) {
        return undefined;
      }

      const existingMembership = await tx
        .select({
          id: organizationMembers.id,
          organizationId: organizationMembers.organizationId,
          userId: organizationMembers.userId,
          role: organizationMembers.role,
          isOwner: organizationMembers.isOwner,
          createdAt: organizationMembers.createdAt,
        })
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, scopedOrgId),
            eq(organizationMembers.userId, input.userId)
          )
        )
        .limit(1);

      const userRows = await tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1);
      const userEmail = userRows[0]?.email ?? acceptedInvite.email;

      if (existingMembership[0] !== undefined) {
        return {
          ...existingMembership[0],
          email: userEmail,
        };
      }

      const [member] = await tx
        .insert(organizationMembers)
        .values({
          organizationId: scopedOrgId,
          userId: input.userId,
          role: input.role,
          isOwner: false,
        })
        .returning({
          id: organizationMembers.id,
          organizationId: organizationMembers.organizationId,
          userId: organizationMembers.userId,
          role: organizationMembers.role,
          isOwner: organizationMembers.isOwner,
          createdAt: organizationMembers.createdAt,
        });

      if (member === undefined) {
        throw new Error('Failed to create organization membership');
      }

      return {
        ...member,
        email: userEmail,
      };
    });
  }
}
