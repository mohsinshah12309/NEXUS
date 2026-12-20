import crypto from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  type ExecutionContext,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import legacy from 'bcryptjs';
import { describe, expect, it } from 'vitest';

import { asOrganizationId, asUserId } from '@nexus/shared';

import {
  ACCESS_TOKEN_EXPIRES_IN_SECONDS,
  BCRYPT_SALT_ROUNDS,
  REFRESH_TOKEN_EXPIRES_IN_SECONDS,
  ROLES_METADATA_KEY,
} from './auth.constants';
import { AuthService, hashRefreshToken } from './auth.service';
import {
  type AuthOrganizationMembershipRecord,
  type AuthOrganizationRecord,
  type AuthRefreshTokenRecord,
  AuthStore,
  type AuthUserRecord,
  type CreateOrgWithAdminInput,
  type CreateUserInput,
  type InsertRefreshTokenInput,
  type RotateRefreshTokenInput,
} from './auth.store';
import { Roles } from './decorators/roles.decorator';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';

it('keeps existing bcryptjs accounts compatible with native bcrypt and rollback', async () => {
  const password = 'nexus-test-✓';
  expect(await bcrypt.compare(password, await legacy.hash(password, 4))).toBe(true);
  expect(await legacy.compare(password, await bcrypt.hash(password, 4))).toBe(true);
});
const TEST_JWT_SECRET = '0123456789abcdef0123456789abcdef';

/**
 * In-memory AuthStore test double for isolated unit testing of AuthService.
 */
class InMemoryAuthStore extends AuthStore {
  readonly organizations = new Map<string, AuthOrganizationRecord>();
  readonly users = new Map<string, AuthUserRecord>();
  readonly memberships = new Map<string, AuthOrganizationMembershipRecord>();
  readonly refreshTokens = new Map<string, AuthRefreshTokenRecord>();

  async findOrganizationById(organizationId: string): Promise<AuthOrganizationRecord | undefined> {
    return this.organizations.get(organizationId);
  }

  async findOrganizationMembership(
    userId: string,
    organizationId: string
  ): Promise<AuthOrganizationMembershipRecord | undefined> {
    return this.memberships.get(`${organizationId}:${userId}`);
  }

  async createOrganizationWithAdminUser(input: CreateOrgWithAdminInput): Promise<AuthUserRecord> {
    for (const org of this.organizations.values()) {
      if (org.slug === input.organizationSlug) {
        throw new ConflictException('Organization slug already exists');
      }
    }

    const org: AuthOrganizationRecord = {
      id: input.session.organizationId,
      name: input.organizationName,
      slug: input.organizationSlug,
    };
    this.organizations.set(org.id, org);

    const now = new Date();
    const user: AuthUserRecord = {
      id: input.session.userId,
      organizationId: org.id,
      email: input.email,
      passwordHash: input.passwordHash,
      role: 'admin',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.users.set(user.id, user);
    this.memberships.set(`${org.id}:${user.id}`, {
      organizationId: org.id,
      userId: user.id,
      role: 'admin',
      isOwner: true,
    });
    await this.insertRefreshToken(input.session);
    return user;
  }

  async createUser(input: CreateUserInput): Promise<AuthUserRecord> {
    for (const existing of this.users.values()) {
      if (existing.organizationId === input.organizationId && existing.email === input.email) {
        throw new ConflictException('Duplicate user email in organization');
      }
    }

    const now = new Date();
    const user: AuthUserRecord = {
      id: crypto.randomUUID(),
      organizationId: input.organizationId,
      email: input.email,
      passwordHash: input.passwordHash,
      role: input.role,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.users.set(user.id, user);
    this.memberships.set(`${input.organizationId}:${user.id}`, {
      organizationId: input.organizationId,
      userId: user.id,
      role: input.role,
      isOwner: false,
    });
    return user;
  }

  async replacePasswordHash(userId: string, previous: string, next: string): Promise<boolean> {
    const user = this.users.get(userId);
    if (!user || user.passwordHash !== previous) return false;
    this.users.set(userId, { ...user, passwordHash: next });
    return true;
  }
  async findUserById(userId: string): Promise<AuthUserRecord | undefined> {
    const user = this.users.get(userId);
    if (user === undefined || user.deletedAt !== null) {
      return undefined;
    }
    return user;
  }

  async findActiveUsersByEmail(
    email: string,
    organizationId?: string
  ): Promise<readonly AuthUserRecord[]> {
    const matches: AuthUserRecord[] = [];
    for (const user of this.users.values()) {
      if (user.deletedAt !== null) {
        continue;
      }
      if (user.email !== email) {
        continue;
      }
      if (organizationId !== undefined && user.organizationId !== organizationId) {
        continue;
      }
      matches.push(user);
    }
    return matches;
  }

  async insertRefreshToken(input: InsertRefreshTokenInput): Promise<AuthRefreshTokenRecord> {
    const record: AuthRefreshTokenRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      organizationId: input.organizationId,
      tokenFamily: input.tokenFamily,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      revokedAt: null,
      replacedByTokenId: null,
      createdAt: new Date(),
    };
    this.refreshTokens.set(record.id, record);
    return record;
  }

  async findRefreshTokenByHash(tokenHash: string): Promise<AuthRefreshTokenRecord | undefined> {
    for (const token of this.refreshTokens.values()) {
      if (token.tokenHash === tokenHash) {
        return token;
      }
    }
    return undefined;
  }

  async rotateRefreshToken(
    input: RotateRefreshTokenInput
  ): Promise<AuthRefreshTokenRecord | undefined> {
    const existing = this.refreshTokens.get(input.existingTokenId);
    if (existing === undefined || existing.revokedAt !== null) {
      return undefined;
    }

    const next = await this.insertRefreshToken({
      userId: input.userId,
      organizationId: input.organizationId,
      tokenFamily: input.tokenFamily,
      tokenHash: input.newTokenHash,
      expiresAt: input.newExpiresAt,
    });

    this.refreshTokens.set(existing.id, {
      ...existing,
      revokedAt: new Date(),
      replacedByTokenId: next.id,
    });

    return next;
  }

  async revokeRefreshTokenFamily(tokenFamily: string): Promise<number> {
    let count = 0;
    const now = new Date();
    for (const [id, token] of this.refreshTokens.entries()) {
      if (token.tokenFamily === tokenFamily && token.revokedAt === null) {
        this.refreshTokens.set(id, { ...token, revokedAt: now });
        count += 1;
      }
    }
    return count;
  }

  async revokeAllUserRefreshTokens(userId: string): Promise<number> {
    let count = 0;
    const now = new Date();
    for (const [id, token] of this.refreshTokens.entries()) {
      if (token.userId === userId && token.revokedAt === null) {
        this.refreshTokens.set(id, { ...token, revokedAt: now });
        count += 1;
      }
    }
    return count;
  }
}

function createAuthFixture(): {
  readonly store: InMemoryAuthStore;
  readonly jwtService: JwtService;
  readonly authService: AuthService;
} {
  process.env['JWT_SECRET'] = TEST_JWT_SECRET;
  const store = new InMemoryAuthStore();
  const jwtService = new JwtService();
  const authService = new AuthService(store, jwtService);
  return { store, jwtService, authService };
}

function createHttpContext(
  request: Record<string, unknown>,
  handler?: () => void
): ExecutionContext {
  class DummyController {}
  const targetHandler = handler ?? ((): void => undefined);
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
    getHandler: () => targetHandler,
    getClass: () => DummyController,
  } as unknown as ExecutionContext;
}

describe('Phase 10 AuthService, JwtAuthGuard, and RolesGuard unit tests', () => {
  it('should configure 12 bcrypt rounds, 15m access expiry, and 7d refresh expiry', () => {
    expect(BCRYPT_SALT_ROUNDS).toBe(12);
    expect(ACCESS_TOKEN_EXPIRES_IN_SECONDS).toBe(900);
    expect(REFRESH_TOKEN_EXPIRES_IN_SECONDS).toBe(604800);
  });

  it('should register a new organization admin with Argon2id hash and SHA-256 refresh token hash', async () => {
    const { store, jwtService, authService } = createAuthFixture();

    const result = await authService.register({
      email: '  Founder@Nexus.Dev ',
      password: 'VeryStrongPassword!123',
      organizationName: 'Acme Robotics',
    });

    expect(result.tokenType).toBe('Bearer');
    expect(result.expiresIn).toBe(900);
    expect(result.refreshExpiresIn).toBe(604800);
    expect(result.user.email).toBe('founder@nexus.dev');
    expect(result.user.role).toBe('admin');

    const storedUser = store.users.get(result.user.id);
    expect(storedUser?.passwordHash).toContain('$argon2id$v=19$m=19456,t=2,p=1$');
    expect(
      await authService.verifyPassword('VeryStrongPassword!123', storedUser?.passwordHash ?? '')
    ).toBe(true);

    const storedTokens = Array.from(store.refreshTokens.values());
    expect(storedTokens).toHaveLength(1);
    expect(storedTokens[0]?.tokenHash).toBe(hashRefreshToken(result.refreshToken));
    expect(storedTokens[0]?.tokenHash).not.toBe(result.refreshToken);

    const decodedAccess = jwtService.verify<{ type: string; exp: number; iat: number }>(
      result.accessToken,
      { secret: TEST_JWT_SECRET }
    );
    expect(decodedAccess.type).toBe('access');
    expect(decodedAccess.exp - decodedAccess.iat).toBe(900);
  });

  it('only migrates a bcrypt record on a verified login, and can sign in again', async () => {
    const { store, authService } = createAuthFixture();
    const input = { email: 'upgrade@example.com', password: 'migration-check' };
    const { user } = await authService.register(input);
    const oldHash = await bcrypt.hash(input.password, 4);
    const record = store.users.get(user.id);
    if (!record) throw new Error('missing test account');
    store.users.set(user.id, { ...record, passwordHash: oldHash });
    await expect(authService.login({ ...input, password: 'incorrect' })).rejects.toBeInstanceOf(
      UnauthorizedException
    );
    expect(store.users.get(user.id)?.passwordHash).toBe(oldHash);
    await authService.login(input);
    expect(store.users.get(user.id)?.passwordHash).toContain('$argon2id$');
    await expect(authService.login(input)).resolves.toHaveProperty('accessToken');
    expect(await store.replacePasswordHash(user.id, oldHash, 'stale')).toBe(false);
  });
  it('should assign viewer role when joining an existing organization and reject duplicate email or missing org', async () => {
    const { authService } = createAuthFixture();

    const admin = await authService.register({
      email: 'owner@nexus.dev',
      password: 'StrongPassword!123',
      organizationName: 'Org One',
    });

    const member = await authService.register({
      email: 'member@nexus.dev',
      password: 'StrongPassword!456',
      organizationId: admin.user.organizationId,
    });
    expect(member.user.role).toBe('viewer');
    expect(member.user.organizationId).toBe(admin.user.organizationId);

    await expect(
      authService.register({
        email: 'member@nexus.dev',
        password: 'StrongPassword!456',
        organizationId: admin.user.organizationId,
      })
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      authService.register({
        email: 'other@nexus.dev',
        password: 'StrongPassword!456',
        organizationId: '11111111-1111-4111-8111-111111111111',
      })
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should authenticate valid credentials, reject invalid passwords, and disambiguate multi-org logins', async () => {
    const { authService } = createAuthFixture();

    const first = await authService.register({
      email: 'shared@nexus.dev',
      password: 'StrongPassword!123',
      organizationName: 'Tenant A',
    });

    const loginOk = await authService.login({
      email: 'shared@nexus.dev',
      password: 'StrongPassword!123',
    });
    expect(loginOk.user.id).toBe(first.user.id);

    await expect(
      authService.login({
        email: 'shared@nexus.dev',
        password: 'WrongPassword!123',
      })
    ).rejects.toBeInstanceOf(UnauthorizedException);

    const second = await authService.register({
      email: 'shared@nexus.dev',
      password: 'StrongPassword!789',
      organizationName: 'Tenant B',
    });

    await expect(
      authService.login({
        email: 'shared@nexus.dev',
        password: 'StrongPassword!789',
      })
    ).rejects.toBeInstanceOf(BadRequestException);

    const scopedLogin = await authService.login({
      email: 'shared@nexus.dev',
      password: 'StrongPassword!789',
      organizationId: second.user.organizationId,
    });
    expect(scopedLogin.user.organizationId).toBe(second.user.organizationId);
  });

  it('should rotate refresh tokens and revoke the whole family if an old refresh token is replayed', async () => {
    const { store, authService } = createAuthFixture();

    const session1 = await authService.register({
      email: 'rotate@nexus.dev',
      password: 'StrongPassword!123',
    });

    const session2 = await authService.refresh(session1.refreshToken);
    expect(session2.refreshToken).not.toBe(session1.refreshToken);
    expect(session2.accessToken).not.toBe(session1.accessToken);

    const firstRecord = await store.findRefreshTokenByHash(hashRefreshToken(session1.refreshToken));
    const secondRecord = await store.findRefreshTokenByHash(
      hashRefreshToken(session2.refreshToken)
    );
    expect(firstRecord?.revokedAt).not.toBeNull();
    expect(firstRecord?.replacedByTokenId).toBe(secondRecord?.id);
    expect(secondRecord?.revokedAt).toBeNull();

    // Replaying the already-rotated refresh token triggers token-family revocation
    await expect(authService.refresh(session1.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException
    );

    // Subsequent attempt using session2 must also fail because the family was revoked
    await expect(authService.refresh(session2.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException
    );
  });

  it('should revoke refresh tokens on logout and reject refresh tokens presented as access tokens', async () => {
    const { authService } = createAuthFixture();

    const session = await authService.register({
      email: 'logout@nexus.dev',
      password: 'StrongPassword!123',
    });

    await expect(authService.verifyAccessToken(session.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException
    );

    const logoutResult = await authService.logout(session.user.id, session.refreshToken);
    expect(logoutResult).toEqual({ status: 'ok', revokedCount: 1 });

    await expect(authService.refresh(session.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException
    );
  });

  it('should protect routes via JwtAuthGuard and enforce RBAC roles via RolesGuard', async () => {
    const { authService } = createAuthFixture();
    const jwtGuard = new JwtAuthGuard(authService);
    const rolesGuard = new RolesGuard(new Reflector());

    const session = await authService.register({
      email: 'guard@nexus.dev',
      password: 'StrongPassword!123',
    });

    const missingAuthCtx = createHttpContext({ headers: {} });
    await expect(jwtGuard.canActivate(missingAuthCtx)).rejects.toBeInstanceOf(
      UnauthorizedException
    );

    const authedRequest: Record<string, unknown> = {
      headers: { authorization: `Bearer ${session.accessToken}` },
    };
    const authedCtx = createHttpContext(authedRequest);
    expect(await jwtGuard.canActivate(authedCtx)).toBe(true);
    expect(authedRequest['user']).toEqual({
      userId: asUserId(session.user.id),
      organizationId: asOrganizationId(session.user.organizationId),
      email: 'guard@nexus.dev',
      role: 'admin',
    });
    expect(authedRequest['organizationId']).toBe(session.user.organizationId);

    class AdminHandlers {
      adminOnly(): void {
        // metadata carrier
      }

      approverOnly(): void {
        // metadata carrier
      }
    }

    const adminDescriptor = Object.getOwnPropertyDescriptor(AdminHandlers.prototype, 'adminOnly');
    const approverDescriptor = Object.getOwnPropertyDescriptor(
      AdminHandlers.prototype,
      'approverOnly'
    );
    if (adminDescriptor === undefined || approverDescriptor === undefined) {
      throw new Error('Expected prototype method descriptors');
    }

    Roles('admin')(AdminHandlers.prototype, 'adminOnly', adminDescriptor);
    Roles('approver')(AdminHandlers.prototype, 'approverOnly', approverDescriptor);

    const adminMethod = AdminHandlers.prototype.adminOnly;
    const approverMethod = AdminHandlers.prototype.approverOnly;
    expect(Reflect.getMetadata(ROLES_METADATA_KEY, adminMethod)).toEqual(['admin']);

    expect(rolesGuard.canActivate(createHttpContext(authedRequest, adminMethod))).toBe(true);
    expect(() => rolesGuard.canActivate(createHttpContext(authedRequest, approverMethod))).toThrow(
      ForbiddenException
    );
    expect(() => rolesGuard.canActivate(createHttpContext({}, adminMethod))).toThrow(
      UnauthorizedException
    );
  });

  it('should reject unauthorized X-Org-Id headers and allow verified multi-org member switches in JwtAuthGuard', async () => {
    const { store, authService } = createAuthFixture();
    const jwtGuard = new JwtAuthGuard(authService);

    const session = await authService.register({
      email: 'multiorg@nexus.dev',
      password: 'StrongPassword!123',
      organizationName: 'Primary Org',
    });

    const otherOrgId = '99999999-9999-4999-8999-999999999999';
    await expect(
      jwtGuard.canActivate(
        createHttpContext({
          headers: {
            authorization: `Bearer ${session.accessToken}`,
            'x-org-id': 'not-a-uuid',
          },
        })
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      jwtGuard.canActivate(
        createHttpContext({
          headers: {
            authorization: `Bearer ${session.accessToken}`,
            'x-org-id': otherOrgId,
          },
        })
      )
    ).rejects.toBeInstanceOf(ForbiddenException);

    store.memberships.set(`${otherOrgId}:${session.user.id}`, {
      organizationId: otherOrgId,
      userId: session.user.id,
      role: 'developer',
      isOwner: false,
    });

    const switchedReq: Record<string, unknown> = {
      headers: {
        authorization: `Bearer ${session.accessToken}`,
        'x-org-id': otherOrgId,
      },
    };
    expect(await jwtGuard.canActivate(createHttpContext(switchedReq))).toBe(true);
    expect(switchedReq['organizationId']).toBe(otherOrgId);
    expect(switchedReq['user']).toMatchObject({
      organizationId: otherOrgId,
      role: 'developer',
    });
  });
});
