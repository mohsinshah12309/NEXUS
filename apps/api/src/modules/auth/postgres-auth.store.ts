/**
 * @nexus/api - PostgreSQL Auth Store (Drizzle ORM)
 * Phase 10: Authentication & JWT Module
 */

import { ConflictException, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';

import { organizationMembers, organizations, refreshTokens, users } from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';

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

const USER_SELECT_COLUMNS = {
  id: users.id,
  organizationId: users.organizationId,
  email: users.email,
  passwordHash: users.passwordHash,
  role: users.role,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
  deletedAt: users.deletedAt,
} as const;

const REFRESH_TOKEN_SELECT_COLUMNS = {
  id: refreshTokens.id,
  userId: refreshTokens.userId,
  organizationId: refreshTokens.organizationId,
  tokenFamily: refreshTokens.tokenFamily,
  tokenHash: refreshTokens.tokenHash,
  expiresAt: refreshTokens.expiresAt,
  revokedAt: refreshTokens.revokedAt,
  replacedByTokenId: refreshTokens.replacedByTokenId,
  createdAt: refreshTokens.createdAt,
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
export class PostgresAuthStore extends AuthStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  async findOrganizationById(organizationId: string): Promise<AuthOrganizationRecord | undefined> {
    const db = this.databaseService.getDb();
    const rows = await db
      .select({
        id: organizations.id,
        name: organizations.name,
        slug: organizations.slug,
      })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);

    return rows[0];
  }

  async createOrganizationWithAdminUser(input: CreateOrgWithAdminInput): Promise<AuthUserRecord> {
    // A single Postgres statement commits the workspace, owner, membership and session together, even over a remote pool.
    try {
      const { rows } = await this.databaseService.getClient().pool.query<AuthUserRecord>(
        `WITH workspace AS (
          INSERT INTO organizations (id, name, slug, plan) VALUES ($5, $1, $2, 'free') RETURNING id
        ), owner_user AS (
          INSERT INTO users (id, organization_id, email, password_hash, role)
          SELECT $6, id, $3, $4, 'admin' FROM workspace
          RETURNING id, organization_id, email, password_hash, role, created_at, updated_at, deleted_at
        ), membership AS (
          INSERT INTO organization_members (organization_id, user_id, role, is_owner)
          SELECT organization_id, id, 'admin', true FROM owner_user RETURNING user_id
        ), issued AS (
          INSERT INTO refresh_tokens (user_id, organization_id, token_family, token_hash, expires_at)
          SELECT id, organization_id, $7, $8, $9 FROM owner_user
          RETURNING user_id
        )
        SELECT id, organization_id AS "organizationId", email, password_hash AS "passwordHash",
               role, created_at AS "createdAt", updated_at AS "updatedAt", deleted_at AS "deletedAt"
        FROM owner_user JOIN membership ON membership.user_id = owner_user.id JOIN issued ON issued.user_id = owner_user.id`,
        [
          input.organizationName,
          input.organizationSlug,
          input.email,
          input.passwordHash,
          input.session.organizationId,
          input.session.userId,
          input.session.tokenFamily,
          input.session.tokenHash,
          input.session.expiresAt,
        ]
      );
      if (!rows[0]) throw new Error('Missing workspace owner');
      return rows[0];
    } catch (error: unknown) {
      if (isUniqueViolationError(error)) {
        throw new ConflictException('Email or organization slug is already registered');
      }
      throw error;
    }
  }

  async createUser(input: CreateUserInput): Promise<AuthUserRecord> {
    const db = this.databaseService.getDb();

    try {
      return await db.transaction(async (tx) => {
        const [createdUser] = await tx
          .insert(users)
          .values({
            organizationId: input.organizationId,
            email: input.email,
            passwordHash: input.passwordHash,
            role: input.role,
          })
          .returning(USER_SELECT_COLUMNS);

        if (createdUser === undefined) {
          throw new Error('Failed to create user record');
        }

        await tx.insert(organizationMembers).values({
          organizationId: input.organizationId,
          userId: createdUser.id,
          role: input.role,
          isOwner: false,
        });

        return createdUser;
      });
    } catch (error: unknown) {
      if (isUniqueViolationError(error)) {
        throw new ConflictException(
          'An account with this email already exists in this organization'
        );
      }
      throw error;
    }
  }

  async findExplicitOrganizationMembership(
    userId: string,
    organizationId: string
  ): Promise<AuthOrganizationMembershipRecord | undefined> {
    const rows = await this.databaseService
      .getDb()
      .select({
        organizationId: organizationMembers.organizationId,
        userId: organizationMembers.userId,
        role: organizationMembers.role,
        isOwner: organizationMembers.isOwner,
      })
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.userId, userId),
          eq(organizationMembers.organizationId, organizationId)
        )
      )
      .limit(1);
    return rows[0];
  }

  async findOrganizationMembership(
    userId: string,
    organizationId: string
  ): Promise<AuthOrganizationMembershipRecord | undefined> {
    const db = this.databaseService.getDb();
    const rows = await db
      .select({
        organizationId: organizationMembers.organizationId,
        userId: organizationMembers.userId,
        role: organizationMembers.role,
        isOwner: organizationMembers.isOwner,
      })
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.userId, userId),
          eq(organizationMembers.organizationId, organizationId)
        )
      )
      .limit(1);

    if (rows[0] !== undefined) {
      return rows[0];
    }

    const legacyHomeRows = await db
      .select({
        organizationId: users.organizationId,
        userId: users.id,
        role: users.role,
      })
      .from(users)
      .where(
        and(eq(users.id, userId), eq(users.organizationId, organizationId), isNull(users.deletedAt))
      )
      .limit(1);

    const legacyHome = legacyHomeRows[0];
    return legacyHome !== undefined
      ? {
          organizationId: legacyHome.organizationId,
          userId: legacyHome.userId,
          role: legacyHome.role,
          isOwner: legacyHome.role === 'admin',
        }
      : undefined;
  }

  async replacePasswordHash(userId: string, previous: string, next: string): Promise<boolean> {
    const rows = await this.databaseService
      .getDb()
      .update(users)
      .set({ passwordHash: next })
      .where(and(eq(users.id, userId), eq(users.passwordHash, previous), isNull(users.deletedAt)))
      .returning({ id: users.id });
    return rows.length === 1;
  }
  async findUserById(userId: string): Promise<AuthUserRecord | undefined> {
    const db = this.databaseService.getDb();
    const rows = await db
      .select(USER_SELECT_COLUMNS)
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1);

    return rows[0];
  }

  async findActiveUsersByEmail(
    email: string,
    organizationId?: string
  ): Promise<readonly AuthUserRecord[]> {
    const db = this.databaseService.getDb();
    const predicate =
      organizationId !== undefined
        ? and(
            eq(users.email, email),
            eq(users.organizationId, organizationId),
            isNull(users.deletedAt)
          )
        : and(eq(users.email, email), isNull(users.deletedAt));

    return db.select(USER_SELECT_COLUMNS).from(users).where(predicate);
  }

  async insertRefreshToken(input: InsertRefreshTokenInput): Promise<AuthRefreshTokenRecord> {
    const db = this.databaseService.getDb();
    const [created] = await db
      .insert(refreshTokens)
      .values({
        userId: input.userId,
        organizationId: input.organizationId,
        tokenFamily: input.tokenFamily,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
      })
      .returning(REFRESH_TOKEN_SELECT_COLUMNS);

    if (created === undefined) {
      throw new Error('Failed to persist refresh token');
    }

    return created;
  }

  async findRefreshTokenByHash(tokenHash: string): Promise<AuthRefreshTokenRecord | undefined> {
    const db = this.databaseService.getDb();
    const rows = await db
      .select(REFRESH_TOKEN_SELECT_COLUMNS)
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, tokenHash))
      .limit(1);

    return rows[0];
  }

  async rotateRefreshToken(
    input: RotateRefreshTokenInput
  ): Promise<AuthRefreshTokenRecord | undefined> {
    const db = this.databaseService.getDb();

    return db.transaction(async (tx) => {
      const revokedAt = new Date();
      const [revokedRow] = await tx
        .update(refreshTokens)
        .set({ revokedAt })
        .where(and(eq(refreshTokens.id, input.existingTokenId), isNull(refreshTokens.revokedAt)))
        .returning({ id: refreshTokens.id });

      if (revokedRow === undefined) {
        return undefined;
      }

      const [nextToken] = await tx
        .insert(refreshTokens)
        .values({
          userId: input.userId,
          organizationId: input.organizationId,
          tokenFamily: input.tokenFamily,
          tokenHash: input.newTokenHash,
          expiresAt: input.newExpiresAt,
        })
        .returning(REFRESH_TOKEN_SELECT_COLUMNS);

      if (nextToken === undefined) {
        throw new Error('Failed to issue rotated refresh token');
      }

      await tx
        .update(refreshTokens)
        .set({ replacedByTokenId: nextToken.id })
        .where(eq(refreshTokens.id, input.existingTokenId));

      return nextToken;
    });
  }

  async revokeRefreshTokenFamily(tokenFamily: string): Promise<number> {
    const db = this.databaseService.getDb();
    const rows = await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.tokenFamily, tokenFamily), isNull(refreshTokens.revokedAt)))
      .returning({ id: refreshTokens.id });

    return rows.length;
  }

  async revokeAllUserRefreshTokens(userId: string): Promise<number> {
    const db = this.databaseService.getDb();
    const rows = await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)))
      .returning({ id: refreshTokens.id });

    return rows.length;
  }
}
