import { createHash, randomBytes } from 'node:crypto';

import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { z } from 'zod';

import { type AuthenticatedUser, asOrganizationId, asUserId } from '@nexus/shared';

import type { AuthStore } from './auth.store';
import type { OidcCodeClient, OidcConfiguration, VerifiedOidcIdentity } from './oidc-code.client';
import type { OidcSessionStore } from './oidc-session.store';

export const OIDC_SESSION_COOKIE = '__Host-nexus_oidc';
export const OIDC_BINDING_COOKIE = '__Host-nexus_oidc_binding';
export const OIDC_SESSION_SECONDS = 3600;
const Bindings = z.array(
  z
    .object({
      issuer: z.string().url(),
      subject: z.string().min(1).max(255),
      userId: z.string().uuid(),
      organizationId: z.string().uuid(),
    })
    .strict()
);
export function oidcConfiguration(env: NodeJS.ProcessEnv): OidcConfiguration | undefined {
  if (env['OIDC_ISSUER'] === undefined || env['OIDC_ISSUER'] === '') return undefined;
  return {
    issuer: env['OIDC_ISSUER'],
    clientId: env['OIDC_CLIENT_ID'] ?? '',
    clientSecret: env['OIDC_CLIENT_SECRET'] ?? '',
    redirectUri: env['OIDC_REDIRECT_URI'] ?? '',
    allowedOrigins: [],
  };
}
export function oidcCookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
export function oidcCookieValue(header: string | undefined, name: string): string | undefined {
  const values = (header ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(name + '='));
  if (values.length !== 1) return undefined;
  const value = values[0]?.slice(name.length + 1);
  return value !== undefined && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}
export function hashOidcSession(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export class OidcBrowserService {
  constructor(
    private readonly client: Pick<OidcCodeClient, 'begin' | 'finish'> | undefined,
    private readonly sessions: OidcSessionStore,
    private readonly users: AuthStore,
    private readonly config: OidcConfiguration | undefined,
    private readonly bindingsJson: () => string = () =>
      process.env['OIDC_IDENTITY_BINDINGS_JSON'] ?? '[]',
    private readonly now: () => number = Date.now
  ) {}
  enabled(): boolean {
    return this.client !== undefined && this.config !== undefined;
  }
  private requireClient(): Pick<OidcCodeClient, 'begin' | 'finish'> {
    if (this.client === undefined || this.config === undefined)
      throw new ServiceUnavailableException('OIDC is not configured');
    return this.client;
  }
  private binding(
    identity: Pick<VerifiedOidcIdentity, 'issuer' | 'subject'>
  ): z.infer<typeof Bindings>[number] {
    const matches = Bindings.parse(JSON.parse(this.bindingsJson()) as unknown).filter(
      (entry) => entry.issuer === identity.issuer && entry.subject === identity.subject
    );
    const match = matches[0];
    if (matches.length !== 1 || match === undefined)
      throw new UnauthorizedException('OIDC identity is not provisioned');
    return match;
  }
  private async principal(userId: string, organizationId: string): Promise<AuthenticatedUser> {
    const user = await this.users.findUserById(userId);
    const member = await this.users.findExplicitOrganizationMembership(userId, organizationId);
    if (user === undefined || user.deletedAt !== null || member === undefined)
      throw new UnauthorizedException('OIDC membership is inactive');
    return {
      userId: asUserId(user.id),
      organizationId: asOrganizationId(member.organizationId),
      email: user.email,
      role: member.role,
    };
  }
  async begin(): Promise<{ authorizationUrl: string; browserBinding: string }> {
    return this.requireClient().begin();
  }
  async finish(input: Parameters<OidcCodeClient['finish']>[0]): Promise<string> {
    let identity: VerifiedOidcIdentity;
    try {
      identity = await this.requireClient().finish(input);
    } catch {
      throw new UnauthorizedException('OIDC authentication failed');
    }
    const binding = this.binding(identity);
    await this.principal(binding.userId, binding.organizationId);
    const token = randomBytes(32).toString('base64url');
    await this.sessions.save({
      tokenHash: hashOidcSession(token),
      ...binding,
      expiresAt: this.now() + OIDC_SESSION_SECONDS * 1000,
    });
    return token;
  }
  assertSameOrigin(origin: string | undefined): void {
    this.requireClient();
    if (
      origin === undefined ||
      this.config === undefined ||
      origin !== new URL(this.config.redirectUri).origin
    )
      throw new ForbiddenException('Same-origin request required');
  }
  async authenticate(token: string, method: string, origin?: string): Promise<AuthenticatedUser> {
    this.requireClient();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) this.assertSameOrigin(origin);
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new UnauthorizedException('Invalid OIDC session');
    const session = await this.sessions.find(hashOidcSession(token), this.now());
    if (session === undefined) throw new UnauthorizedException('OIDC session expired or revoked');
    const binding = this.binding(session);
    if (binding.userId !== session.userId || binding.organizationId !== session.organizationId)
      throw new UnauthorizedException('OIDC identity binding changed');
    return this.principal(session.userId, session.organizationId);
  }
  async logout(token: string | undefined, origin: string | undefined): Promise<void> {
    this.assertSameOrigin(origin);
    if (token !== undefined) await this.sessions.revoke(hashOidcSession(token));
  }
}
