import crypto from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  type ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { type SQL, eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import {
  type OrganizationSettings,
  type RoleName,
  asOrganizationId,
  asUserId,
  organizations,
  withTenantFilter,
} from '@nexus/shared';

import {
  resolveTenantContext,
  tenantContextMiddleware,
} from '../../common/middleware/tenant-context.middleware';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import { TenantGuard } from './guards/tenant.guard';
import { OrganizationsService, hashInviteToken } from './organizations.service';
import {
  type CreateOrganizationInviteInput,
  type CreateOrganizationWithOwnerInput,
  type OrganizationInviteRecord,
  type OrganizationMemberRecord,
  type OrganizationRecord,
  OrganizationsStore,
} from './organizations.store';

/**
 * In-memory OrganizationsStore test double for isolated unit testing of OrganizationsService.
 */
class InMemoryOrganizationsStore extends OrganizationsStore {
  readonly orgs = new Map<string, OrganizationRecord>();
  readonly members = new Map<string, OrganizationMemberRecord>();
  readonly invites = new Map<string, OrganizationInviteRecord>();
  readonly userEmails = new Map<string, string>();

  async createOrganizationWithOwner(
    input: CreateOrganizationWithOwnerInput
  ): Promise<OrganizationRecord> {
    for (const existing of this.orgs.values()) {
      if (existing.slug === input.slug) {
        throw new ConflictException(`Organization slug "${input.slug}" is already in use`);
      }
    }

    const now = new Date();
    const org: OrganizationRecord = {
      id: crypto.randomUUID(),
      name: input.name,
      slug: input.slug,
      plan: input.plan,
      settings: input.settings,
      createdAt: now,
      updatedAt: now,
    };
    this.orgs.set(org.id, org);

    const member: OrganizationMemberRecord = {
      id: crypto.randomUUID(),
      organizationId: org.id,
      userId: input.ownerUserId,
      email: this.userEmails.get(input.ownerUserId) ?? 'owner@nexus.dev',
      role: 'admin',
      isOwner: true,
      createdAt: now,
    };
    this.members.set(`${org.id}:${input.ownerUserId}`, member);
    return org;
  }

  async listOrganizationsForUser(userId: string): Promise<readonly OrganizationRecord[]> {
    const result: OrganizationRecord[] = [];
    for (const member of this.members.values()) {
      if (member.userId === userId) {
        const org = this.orgs.get(member.organizationId);
        if (org !== undefined) {
          result.push(org);
        }
      }
    }
    return result;
  }

  async findOrganizationByIdScoped(
    organizationId: string
  ): Promise<OrganizationRecord | undefined> {
    return this.orgs.get(organizationId);
  }

  async updateSettingsScoped(
    organizationId: string,
    settings: OrganizationSettings
  ): Promise<OrganizationRecord | undefined> {
    const existing = this.orgs.get(organizationId);
    if (existing === undefined) {
      return undefined;
    }

    const updated: OrganizationRecord = {
      ...existing,
      settings,
      updatedAt: new Date(),
    };
    this.orgs.set(organizationId, updated);
    return updated;
  }

  async listMembersScoped(organizationId: string): Promise<readonly OrganizationMemberRecord[]> {
    return Array.from(this.members.values()).filter((m) => m.organizationId === organizationId);
  }

  async findMemberByEmailScoped(
    organizationId: string,
    email: string
  ): Promise<OrganizationMemberRecord | undefined> {
    const normalized = email.trim().toLowerCase();
    return Array.from(this.members.values()).find(
      (m) => m.organizationId === organizationId && m.email.toLowerCase() === normalized
    );
  }

  async createInviteScoped(
    input: CreateOrganizationInviteInput
  ): Promise<OrganizationInviteRecord> {
    const invite: OrganizationInviteRecord = {
      id: crypto.randomUUID(),
      organizationId: input.organizationId,
      email: input.email.trim().toLowerCase(),
      role: input.role,
      invitedBy: input.invitedBy,
      tokenHash: input.tokenHash,
      status: 'pending',
      expiresAt: input.expiresAt,
      acceptedAt: null,
      createdAt: new Date(),
    };
    this.invites.set(invite.id, invite);
    return invite;
  }

  async listInvitesScoped(organizationId: string): Promise<readonly OrganizationInviteRecord[]> {
    return Array.from(this.invites.values()).filter((i) => i.organizationId === organizationId);
  }

  async findInviteByTokenHash(tokenHash: string): Promise<OrganizationInviteRecord | undefined> {
    return Array.from(this.invites.values()).find((i) => i.tokenHash === tokenHash);
  }

  async markInviteExpired(inviteId: string, organizationId: string): Promise<void> {
    const invite = this.invites.get(inviteId);
    if (
      invite !== undefined &&
      invite.organizationId === organizationId &&
      invite.status === 'pending'
    ) {
      this.invites.set(inviteId, { ...invite, status: 'expired' });
    }
  }

  async acceptInviteTransaction(input: {
    readonly inviteId: string;
    readonly organizationId: string;
    readonly userId: string;
    readonly role: RoleName;
  }): Promise<OrganizationMemberRecord | undefined> {
    const invite = this.invites.get(input.inviteId);
    if (
      invite === undefined ||
      invite.organizationId !== input.organizationId ||
      invite.status !== 'pending'
    ) {
      return undefined;
    }

    this.invites.set(invite.id, {
      ...invite,
      status: 'accepted',
      acceptedAt: new Date(),
    });

    const member: OrganizationMemberRecord = {
      id: crypto.randomUUID(),
      organizationId: input.organizationId,
      userId: input.userId,
      email: this.userEmails.get(input.userId) ?? invite.email,
      role: input.role,
      isOwner: false,
      createdAt: new Date(),
    };
    this.members.set(`${input.organizationId}:${input.userId}`, member);
    return member;
  }
}

class ProbeScopedPgRepository extends TenantScopedPgRepository {
  buildPredicate(organizationId: string, extra?: SQL): SQL {
    return this.scopeWhere(organizations.id, organizationId, extra);
  }

  verifyRecord<TRecord extends { readonly organizationId: string }>(
    actorOrgId: string,
    record: TRecord
  ): TRecord {
    return this.assertRecordBelongsToOrg(actorOrgId, record);
  }
}

describe('Phase 11 Organization Multi-Tenancy unit tests', () => {
  const orgA = asOrganizationId('11111111-1111-4111-8111-111111111111');
  const orgB = asOrganizationId('22222222-2222-4222-8222-222222222222');
  const userA = asUserId('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  const userB = asUserId('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

  it('should create organizations with owner assignment, update settings, and deny cross-tenant access', async () => {
    const store = new InMemoryOrganizationsStore();
    store.userEmails.set(userA, 'owner-a@nexus.dev');
    const service = new OrganizationsService(store);

    const created = await service.createOrganization(
      { userId: userA, organizationId: orgA, email: 'owner-a@nexus.dev', role: 'admin' },
      {
        name: 'Alpha Ops',
        slug: 'alpha-ops',
        plan: 'starter',
        settings: { monthlyBudgetUsd: 500, retentionDays: 60, allowedRegions: ['us-east-1'] },
      }
    );

    expect(created.slug).toBe('alpha-ops');
    expect(created.plan).toBe('starter');

    const members = await service.listMembers(created.id, created.id);
    expect(members).toHaveLength(1);
    expect(members[0]?.isOwner).toBe(true);
    expect(members[0]?.role).toBe('admin');

    const updated = await service.updateSettings(created.id, created.id, {
      monthlyBudgetUsd: 1200,
      allowedRegions: ['us-east-1', 'eu-west-1'],
    });
    expect(updated.settings).toEqual({
      monthlyBudgetUsd: 1200,
      retentionDays: 60,
      allowedRegions: ['us-east-1', 'eu-west-1'],
    });

    await expect(service.getOrganization(orgB, created.id)).rejects.toBeInstanceOf(
      ForbiddenException
    );
    await expect(
      service.updateSettings(orgB, created.id, { retentionDays: 30 })
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('should handle email invites, duplicate/wrong-email/expired checks, and acceptance', async () => {
    const store = new InMemoryOrganizationsStore();
    store.userEmails.set(userA, 'admin@nexus.dev');
    store.userEmails.set(userB, 'invitee@nexus.dev');
    const service = new OrganizationsService(store);

    const org = await service.createOrganization(
      { userId: userA, organizationId: orgA, email: 'admin@nexus.dev', role: 'admin' },
      { name: 'Beta Org', plan: 'free', settings: {} }
    );

    const invite = await service.inviteMember(
      {
        userId: userA,
        organizationId: asOrganizationId(org.id),
        email: 'admin@nexus.dev',
        role: 'admin',
      },
      org.id,
      { email: 'Invitee@Nexus.DEV', role: 'developer' }
    );
    expect(invite.email).toBe('invitee@nexus.dev');
    expect(invite.status).toBe('pending');
    expect(invite.inviteToken.length).toBeGreaterThan(20);

    await expect(
      service.inviteMember(
        {
          userId: userA,
          organizationId: asOrganizationId(org.id),
          email: 'admin@nexus.dev',
          role: 'admin',
        },
        org.id,
        { email: 'invitee@nexus.dev', role: 'viewer' }
      )
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      service.acceptInvite(
        { userId: userA, organizationId: orgA, email: 'wrong-user@nexus.dev', role: 'viewer' },
        invite.inviteToken
      )
    ).rejects.toBeInstanceOf(ForbiddenException);

    const accepted = await service.acceptInvite(
      { userId: userB, organizationId: orgB, email: 'invitee@nexus.dev', role: 'viewer' },
      invite.inviteToken
    );
    expect(accepted.organizationId).toBe(org.id);
    expect(accepted.role).toBe('developer');
    expect(accepted.isOwner).toBe(false);

    // Expired token handling
    const storedExpiredToken = 'expired-token-value';
    await store.createInviteScoped({
      organizationId: org.id,
      email: 'late@nexus.dev',
      role: 'viewer',
      invitedBy: userA,
      tokenHash: hashInviteToken(storedExpiredToken),
      expiresAt: new Date(Date.now() - 10_000),
    });

    await expect(
      service.acceptInvite(
        { userId: userB, organizationId: orgB, email: 'late@nexus.dev', role: 'viewer' },
        storedExpiredToken
      )
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.acceptInvite(
        { userId: userB, organizationId: orgB, email: 'late@nexus.dev', role: 'viewer' },
        storedExpiredToken
      )
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      service.acceptInvite(
        { userId: userB, organizationId: orgB, email: 'invitee@nexus.dev', role: 'viewer' },
        'non-existent-token'
      )
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should extract organizationId from verified JWT or X-Org-Id header in tenantContextMiddleware', () => {
    const previousSecret = process.env['JWT_SECRET'];
    const secret = '0123456789abcdef0123456789abcdef';
    process.env['JWT_SECRET'] = secret;

    try {
      const jwtService = new JwtService();
      const validJwt = jwtService.sign({ sub: userA, orgId: orgA, type: 'access' }, { secret });

      const fromJwt = resolveTenantContext({ authorization: `Bearer ${validJwt}` });
      expect(fromJwt.organizationId).toBe(orgA);
      expect(fromJwt.source).toBe('jwt');

      const fromHeader = resolveTenantContext({
        authorization: `Bearer ${validJwt}`,
        'x-org-id': orgB,
      });
      expect(fromHeader.organizationId).toBe(orgB);
      expect(fromHeader.source).toBe('header');
      expect(fromHeader.jwtOrgId).toBe(orgA);

      const tampered = resolveTenantContext({
        authorization: `Bearer ${validJwt}tampered`,
      });
      expect(tampered.jwtOrgId).toBeUndefined();

      const next = vi.fn();
      const req: { headers: Record<string, string>; organizationId?: string } = {
        headers: { 'x-org-id': orgA },
      };
      tenantContextMiddleware(req, {}, next);
      expect(req.organizationId).toBe(orgA);
      expect(next).toHaveBeenCalledTimes(1);
    } finally {
      if (previousSecret === undefined) {
        delete process.env['JWT_SECRET'];
      } else {
        process.env['JWT_SECRET'] = previousSecret;
      }
    }
  });

  it('should enforce tenant isolation in TenantGuard, TenantScopedPgRepository, and withTenantFilter', () => {
    const guard = new TenantGuard();

    const sameOrgCtx = {
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'GET',
          url: `/api/v1/organizations/${orgA}`,
          organizationId: orgA,
          params: { id: orgA },
        }),
      }),
    } as unknown as ExecutionContext;
    expect(guard.canActivate(sameOrgCtx)).toBe(true);

    const crossOrgCtx = {
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'GET',
          url: `/api/v1/organizations/${orgB}`,
          organizationId: orgA,
          params: { id: orgB },
        }),
      }),
    } as unknown as ExecutionContext;
    expect(() => guard.canActivate(crossOrgCtx)).toThrow(ForbiddenException);

    const pgRepo = new ProbeScopedPgRepository();
    expect(() => pgRepo.buildPredicate('   ')).toThrow(ForbiddenException);
    expect(pgRepo.buildPredicate(orgA, eq(organizations.slug, 'alpha'))).toBeDefined();
    expect(() => pgRepo.verifyRecord(orgA, { id: 'rec-1', organizationId: orgB })).toThrow(
      ForbiddenException
    );

    const mongoFilter = withTenantFilter(orgA, {
      status: 'running',
      organizationId: orgB,
    });
    expect(mongoFilter).toEqual({ status: 'running', organizationId: orgA });
    expect(() => withTenantFilter('  ')).toThrow('organizationId');
  });
});
