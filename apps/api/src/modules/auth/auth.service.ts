/**
 * @nexus/api - Authentication & JWT Service
 * Phase 10: Login, register, refresh token rotation, logout, Argon2id with legacy bcrypt verification, and JWT signing/verification
 */

import crypto from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import * as bcrypt from 'bcrypt';

import {
  type AuthTokenResponseDTO,
  type AuthUserResponseDTO,
  type LoginRequestDTO,
  type LogoutResponseDTO,
  type RegisterRequestDTO,
} from '@nexus/contracts';
import {
  type AuthTokenPayload,
  type AuthenticatedUser,
  asOrganizationId,
  asUserId,
} from '@nexus/shared';

import type { SessionDashboard } from '../../session-dashboard';

import {
  ACCESS_TOKEN_EXPIRES_IN_SECONDS,
  REFRESH_TOKEN_EXPIRES_IN_SECONDS,
} from './auth.constants';
import {
  type AuthOrganizationMembershipRecord,
  type AuthUserRecord,
  type InsertRefreshTokenInput,
  AuthStore,
} from './auth.store';

type TokenIdentity = Pick<AuthUserRecord, 'id' | 'organizationId' | 'email' | 'role'>;
function toOrganizationSlug(rawName: string): string {
  const base = rawName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base.length > 0 ? base : 'org'}-${suffix}`;
}

export function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function toAuthUserResponse(user: AuthUserRecord): AuthUserResponseDTO {
  return {
    id: user.id,
    organizationId: user.organizationId,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly authStore: AuthStore,
    private readonly jwtService: JwtService
  ) {}

  private getJwtSecret(): string {
    const secret = process.env['JWT_SECRET']?.trim() ?? '';
    if (secret.length === 0) {
      throw new InternalServerErrorException('JWT_SECRET is not configured');
    }
    return secret;
  }

  async hashPassword(password: string): Promise<string> {
    return argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
  }

  async verifyPassword(password: string, passwordHash: string): Promise<boolean> {
    if (passwordHash.startsWith('$argon2id$')) return argon2.verify(passwordHash, password);
    return bcrypt.compare(password, passwordHash);
  }

  async register(
    input: RegisterRequestDTO,
    dashboard?: SessionDashboard
  ): Promise<AuthTokenResponseDTO> {
    const email = input.email.trim().toLowerCase();
    const passwordHash = await this.hashPassword(input.password);

    let user: AuthUserRecord;
    if (input.organizationId !== undefined) {
      const existingOrg = await this.authStore.findOrganizationById(input.organizationId);
      if (existingOrg === undefined) {
        throw new NotFoundException(`Organization "${input.organizationId}" not found`);
      }

      const existingUsers = await this.authStore.findActiveUsersByEmail(
        email,
        input.organizationId
      );
      if (existingUsers.length > 0) {
        throw new ConflictException(
          'An account with this email already exists in this organization'
        );
      }

      user = await this.authStore.createUser({
        organizationId: input.organizationId,
        email,
        passwordHash,
        role: 'viewer',
      });
    } else {
      const emailLocalPart = email.split('@')[0] ?? 'Workspace';
      const organizationName = input.organizationName?.trim() ?? `${emailLocalPart} Workspace`;
      const organizationSlug = toOrganizationSlug(organizationName);

      // Generate identifiers on the server. Nothing is returned until all four
      // records commit atomically. A brand-new workspace has no prior incidents.
      const identity: TokenIdentity = {
        id: crypto.randomUUID(),
        organizationId: crypto.randomUUID(),
        email,
        role: 'admin',
      };
      const prepared = await this.prepareTokens(identity, crypto.randomUUID());
      user = await this.authStore.createOrganizationWithAdminUser({
        session: prepared.record,
        organizationName,
        organizationSlug,
        email,
        passwordHash,
      });
      return {
        ...prepared.tokens,
        user: toAuthUserResponse(user),
        ...(dashboard ? { dashboard: { jobs: [], pending: [] } } : {}),
      };
    }

    return this.startSession(user, dashboard);
  }

  async login(input: LoginRequestDTO, dashboard?: SessionDashboard): Promise<AuthTokenResponseDTO> {
    const email = input.email.trim().toLowerCase();
    const matches = await this.authStore.findActiveUsersByEmail(email, input.organizationId);

    if (matches.length === 0) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (matches.length > 1) {
      throw new BadRequestException(
        'Multiple organizations exist for this email; specify organizationId'
      );
    }

    const user = matches[0];
    if (user === undefined) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const validPassword = await this.verifyPassword(input.password, user.passwordHash);
    if (!validPassword) {
      throw new UnauthorizedException('Invalid email or password');
    }

    // A legacy bcrypt password may have been truncated at 72 bytes. Don't
    // bind a longer, unverified suffix to an account during migration.
    if (user.passwordHash.startsWith('$2') && Buffer.byteLength(input.password) < 72) {
      const replacement = await this.hashPassword(input.password);
      const updated = await this.authStore.replacePasswordHash(
        user.id,
        user.passwordHash,
        replacement
      );
      if (!updated) {
        const current = await this.authStore.findUserById(user.id);
        if (!current || !(await this.verifyPassword(input.password, current.passwordHash)))
          throw new UnauthorizedException('Invalid email or password');
      }
    }
    return this.startSession(user, dashboard);
  }

  async refresh(refreshToken: string): Promise<AuthTokenResponseDTO> {
    const payload = await this.verifyRefreshToken(refreshToken);
    const tokenHash = hashRefreshToken(refreshToken);
    const existingRecord = await this.authStore.findRefreshTokenByHash(tokenHash);

    if (existingRecord === undefined) {
      throw new UnauthorizedException('Refresh token is unrecognized');
    }

    if (existingRecord.revokedAt !== null) {
      // Refresh token reuse indicates theft or replay; invalidate the whole family.
      await this.authStore.revokeRefreshTokenFamily(existingRecord.tokenFamily);
      throw new UnauthorizedException('Refresh token has been revoked');
    }

    if (existingRecord.expiresAt.getTime() <= Date.now()) {
      await this.authStore.revokeRefreshTokenFamily(existingRecord.tokenFamily);
      throw new UnauthorizedException('Refresh token has expired');
    }

    const user = await this.authStore.findUserById(payload.sub);
    if (user === undefined || user.deletedAt !== null) {
      await this.authStore.revokeRefreshTokenFamily(existingRecord.tokenFamily);
      throw new UnauthorizedException('Account is inactive or deleted');
    }

    const accessToken = await this.signAccessToken(user);
    const nextRefreshToken = await this.signRefreshToken(user, existingRecord.tokenFamily);
    const newTokenHash = hashRefreshToken(nextRefreshToken);
    const newExpiresAt = new Date(Date.now() + REFRESH_TOKEN_EXPIRES_IN_SECONDS * 1000);

    const rotated = await this.authStore.rotateRefreshToken({
      existingTokenId: existingRecord.id,
      userId: user.id,
      organizationId: user.organizationId,
      tokenFamily: existingRecord.tokenFamily,
      newTokenHash,
      newExpiresAt,
    });

    if (rotated === undefined) {
      await this.authStore.revokeRefreshTokenFamily(existingRecord.tokenFamily);
      throw new UnauthorizedException('Refresh token has already been used');
    }

    return {
      accessToken,
      refreshToken: nextRefreshToken,
      tokenType: 'Bearer',
      expiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
      refreshExpiresIn: REFRESH_TOKEN_EXPIRES_IN_SECONDS,
      user: toAuthUserResponse(user),
    };
  }

  async logout(userId: string, refreshToken?: string): Promise<LogoutResponseDTO> {
    if (refreshToken !== undefined) {
      const payload = await this.verifyRefreshToken(refreshToken);
      if (payload.sub !== userId) {
        throw new UnauthorizedException('Refresh token does not belong to authenticated user');
      }

      const tokenHash = hashRefreshToken(refreshToken);
      const existing = await this.authStore.findRefreshTokenByHash(tokenHash);
      if (existing === undefined || existing.userId !== userId) {
        return { status: 'ok', revokedCount: 0 };
      }

      const revokedCount = await this.authStore.revokeRefreshTokenFamily(existing.tokenFamily);
      return { status: 'ok', revokedCount };
    }

    const revokedCount = await this.authStore.revokeAllUserRefreshTokens(userId);
    return { status: 'ok', revokedCount };
  }

  async getMe(userId: string): Promise<AuthUserResponseDTO> {
    const user = await this.authStore.findUserById(userId);
    if (user === undefined || user.deletedAt !== null) {
      throw new UnauthorizedException('User account is not available');
    }

    return toAuthUserResponse(user);
  }

  async verifyAccessToken(token: string): Promise<AuthenticatedUser> {
    const payload = await this.verifyToken(token, 'access');
    return {
      userId: asUserId(payload.sub),
      organizationId: asOrganizationId(payload.orgId),
      email: payload.email,
      role: payload.role,
    };
  }

  async resolveOrganizationMembership(
    userId: string,
    organizationId: string
  ): Promise<AuthOrganizationMembershipRecord | undefined> {
    return this.authStore.findOrganizationMembership(userId, organizationId);
  }

  async verifyRefreshToken(token: string): Promise<AuthTokenPayload> {
    return this.verifyToken(token, 'refresh');
  }

  private async startSession(
    user: AuthUserRecord,
    dashboard?: SessionDashboard
  ): Promise<AuthTokenResponseDTO> {
    const session = this.issueSessionTokens(user, crypto.randomUUID());
    if (!dashboard) return session;
    // A slow or unavailable dashboard must not turn successful auth into an error.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const [tokens, snapshot] = await Promise.all([
        session,
        Promise.race([
          dashboard.read(user.organizationId, user.id).catch(() => undefined),
          new Promise<undefined>((resolve) => {
            timer = setTimeout(() => resolve(undefined), 650);
          }),
        ]),
      ]);
      return snapshot ? Object.assign(tokens, { dashboard: snapshot }) : tokens;
    } finally {
      clearTimeout(timer);
    }
  }
  private async issueSessionTokens(
    user: AuthUserRecord,
    tokenFamily: string
  ): Promise<AuthTokenResponseDTO> {
    const prepared = await this.prepareTokens(user, tokenFamily);
    await this.authStore.insertRefreshToken(prepared.record);
    return { ...prepared.tokens, user: toAuthUserResponse(user) };
  }

  private async prepareTokens(
    user: TokenIdentity,
    tokenFamily: string
  ): Promise<{
    record: InsertRefreshTokenInput;
    tokens: Omit<AuthTokenResponseDTO, 'user'>;
  }> {
    const [accessToken, refreshToken] = await Promise.all([
      this.signAccessToken(user),
      this.signRefreshToken(user, tokenFamily),
    ]);

    return {
      record: {
        userId: user.id,
        organizationId: user.organizationId,
        tokenFamily,
        tokenHash: hashRefreshToken(refreshToken),
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_EXPIRES_IN_SECONDS * 1000),
      },
      tokens: {
        accessToken,
        refreshToken,
        tokenType: 'Bearer',
        expiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
        refreshExpiresIn: REFRESH_TOKEN_EXPIRES_IN_SECONDS,
      },
    };
  }

  private async signAccessToken(user: TokenIdentity): Promise<string> {
    const payload: AuthTokenPayload = {
      sub: asUserId(user.id),
      orgId: asOrganizationId(user.organizationId),
      email: user.email,
      role: user.role,
      type: 'access',
      jti: crypto.randomUUID(),
    };

    return this.jwtService.signAsync(payload, {
      secret: this.getJwtSecret(),
      algorithm: 'HS256',
      expiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
    });
  }

  private async signRefreshToken(user: TokenIdentity, familyId: string): Promise<string> {
    const payload: AuthTokenPayload = {
      sub: asUserId(user.id),
      orgId: asOrganizationId(user.organizationId),
      email: user.email,
      role: user.role,
      type: 'refresh',
      jti: crypto.randomUUID(),
      familyId,
    };

    return this.jwtService.signAsync(payload, {
      secret: this.getJwtSecret(),
      algorithm: 'HS256',
      expiresIn: REFRESH_TOKEN_EXPIRES_IN_SECONDS,
    });
  }

  private async verifyToken(
    token: string,
    expectedType: 'access' | 'refresh'
  ): Promise<AuthTokenPayload> {
    try {
      const payload = await this.jwtService.verifyAsync<AuthTokenPayload>(token, {
        secret: this.getJwtSecret(),
        algorithms: ['HS256'],
      });

      if (payload.type !== expectedType || typeof payload.sub !== 'string') {
        throw new UnauthorizedException('Invalid token type');
      }

      return payload;
    } catch (error: unknown) {
      if (error instanceof InternalServerErrorException) {
        throw error;
      }
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      throw new UnauthorizedException('Invalid or expired token');
    }
  }
}
