/**
 * @nexus/api - Auth Persistence Abstraction
 * Phase 10: Authentication & JWT Module
 */

import type { RoleName } from '@nexus/shared';

export interface AuthUserRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly role: RoleName;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt: Date | null;
}

export interface AuthOrganizationRecord {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
}

export interface AuthRefreshTokenRecord {
  readonly id: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly tokenFamily: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  readonly replacedByTokenId: string | null;
  readonly createdAt: Date;
}

export interface CreateOrgWithAdminInput {
  readonly session: InsertRefreshTokenInput;
  readonly organizationName: string;
  readonly organizationSlug: string;
  readonly email: string;
  readonly passwordHash: string;
}

export interface CreateUserInput {
  readonly organizationId: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly role: RoleName;
}

export interface InsertRefreshTokenInput {
  readonly userId: string;
  readonly organizationId: string;
  readonly tokenFamily: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
}

export interface RotateRefreshTokenInput {
  readonly existingTokenId: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly tokenFamily: string;
  readonly newTokenHash: string;
  readonly newExpiresAt: Date;
}

export interface AuthOrganizationMembershipRecord {
  readonly organizationId: string;
  readonly userId: string;
  readonly role: RoleName;
  readonly isOwner: boolean;
}

export abstract class AuthStore {
  // Explicit membership only; legacy home-organization fallback must not grant SSO access.
  async findExplicitOrganizationMembership(
    _userId: string,
    _organizationId: string
  ): Promise<AuthOrganizationMembershipRecord | undefined> {
    return undefined;
  }

  abstract findOrganizationById(
    organizationId: string
  ): Promise<AuthOrganizationRecord | undefined>;

  abstract findOrganizationMembership(
    userId: string,
    organizationId: string
  ): Promise<AuthOrganizationMembershipRecord | undefined>;

  abstract createOrganizationWithAdminUser(input: CreateOrgWithAdminInput): Promise<AuthUserRecord>;

  abstract createUser(input: CreateUserInput): Promise<AuthUserRecord>;

  abstract replacePasswordHash(userId: string, previous: string, next: string): Promise<boolean>;

  abstract findUserById(userId: string): Promise<AuthUserRecord | undefined>;

  abstract findActiveUsersByEmail(
    email: string,
    organizationId?: string
  ): Promise<readonly AuthUserRecord[]>;

  abstract insertRefreshToken(input: InsertRefreshTokenInput): Promise<AuthRefreshTokenRecord>;

  abstract findRefreshTokenByHash(tokenHash: string): Promise<AuthRefreshTokenRecord | undefined>;

  abstract rotateRefreshToken(
    input: RotateRefreshTokenInput
  ): Promise<AuthRefreshTokenRecord | undefined>;

  abstract revokeRefreshTokenFamily(tokenFamily: string): Promise<number>;

  abstract revokeAllUserRefreshTokens(userId: string): Promise<number>;
}
