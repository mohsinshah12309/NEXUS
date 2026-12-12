import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

import { type ExecutionContext, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { describe, expect, it, vi } from 'vitest';

import type { AuthService } from './auth.service';
import type { AuthStore, AuthUserRecord, AuthOrganizationMembershipRecord } from './auth.store';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import {
  OidcBrowserService,
  oidcCookie,
  oidcCookieValue,
  OIDC_SESSION_COOKIE,
  OIDC_BINDING_COOKIE,
} from './oidc-browser.service';
import { InMemoryOidcSessionStore } from './oidc-session.store';
const { OidcController } = createRequire(import.meta.url)(
  '../../../dist/modules/auth/oidc.controller.js'
) as { OidcController: new (...args: never[]) => unknown };

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Required test fixture value missing');
  return value;
}
function fixture(): {
  service: OidcBrowserService;
  sessions: InMemoryOidcSessionStore;
  users: Pick<AuthStore, 'findUserById' | 'findExplicitOrganizationMembership'>;
  user: AuthUserRecord;
  member: AuthOrganizationMembershipRecord;
  bindings: { issuer: string; subject: string; userId: string; organizationId: string }[];
  advance(ms: number): void;
} {
  const user: AuthUserRecord = {
    id: randomUUID(),
    organizationId: randomUUID(),
    email: 'member@example.test',
    role: 'admin',
    passwordHash: 'unused',
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  };
  const member: AuthOrganizationMembershipRecord = {
    userId: user.id,
    organizationId: user.organizationId,
    role: 'viewer',
    isOwner: false,
  };
  const users = {
    findUserById: vi.fn(async () => user as AuthUserRecord | undefined),
    findExplicitOrganizationMembership: vi.fn(
      async () => member as AuthOrganizationMembershipRecord | undefined
    ),
  };
  const bindings = [
    {
      issuer: 'https://identity.example.test',
      subject: 'subject-1',
      userId: user.id,
      organizationId: user.organizationId,
    },
  ];
  const client = {
    begin: vi.fn(async () => ({
      authorizationUrl: 'https://identity.example.test/authorize',
      browserBinding: 'b'.repeat(43),
    })),
    finish: vi.fn(async () => ({
      issuer: required(bindings[0]).issuer,
      subject: 'subject-1',
      emailVerified: true,
      email: 'attacker@example.test',
    })),
  };
  let now = Date.now();
  const sessions = new InMemoryOidcSessionStore();
  const service = new OidcBrowserService(
    client,
    sessions,
    users as unknown as AuthStore,
    {
      issuer: required(bindings[0]).issuer,
      clientId: 'client',
      clientSecret: 'fixture-only',
      redirectUri: 'https://app.example.test/api/v1/auth/oidc/callback',
      allowedOrigins: [],
    },
    () => JSON.stringify(bindings),
    () => now
  );
  return {
    service,
    sessions,
    users,
    user,
    member,
    bindings,
    advance: (ms): void => {
      now += ms;
    },
  };
}
const input = { state: 's'.repeat(43), code: 'fixture', browserBinding: 'b'.repeat(43) };
function context(request: Record<string, unknown>): ExecutionContext {
  return { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
}
describe('OIDC application sessions', () => {
  it('stores only a session hash and resolves local role/email rather than provider claims', async () => {
    const f = fixture(),
      token = await f.service.finish(input);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify([...f.sessions.records.values()])).not.toContain(token);
    expect(await f.service.authenticate(token, 'GET')).toMatchObject({
      userId: f.user.id,
      organizationId: f.user.organizationId,
      role: 'viewer',
      email: f.user.email,
    });
    const next = await f.service.finish(input);
    expect(next).not.toBe(token);
  });
  it('rejects unmapped, ambiguous and remapped identities without email linking', async () => {
    const f = fixture(),
      token = await f.service.finish(input);
    required(f.bindings[0]).userId = randomUUID();
    await expect(f.service.authenticate(token, 'GET')).rejects.toThrow('binding changed');
    f.bindings.push({ ...required(f.bindings[0]) });
    await expect(f.service.finish(input)).rejects.toThrow('not provisioned');
    f.bindings.splice(0);
    await expect(f.service.authenticate(token, 'GET')).rejects.toThrow('not provisioned');
  });
  it('checks membership removal, role changes and disabled users on every request', async () => {
    const f = fixture(),
      token = await f.service.finish(input);
    vi.mocked(f.users.findExplicitOrganizationMembership).mockResolvedValue({
      ...f.member,
      role: 'developer',
    });
    expect(await f.service.authenticate(token, 'GET')).toMatchObject({ role: 'developer' });
    vi.mocked(f.users.findExplicitOrganizationMembership).mockResolvedValue(undefined);
    await expect(f.service.authenticate(token, 'GET')).rejects.toThrow('inactive');
    await expect(f.service.finish(input)).rejects.toThrow('inactive');
    vi.mocked(f.users.findExplicitOrganizationMembership).mockResolvedValue(f.member);
    vi.mocked(f.users.findUserById).mockResolvedValue({ ...f.user, deletedAt: new Date() });
    await expect(f.service.authenticate(token, 'GET')).rejects.toThrow('inactive');
  });
  it('expires absolutely and revokes logout immediately without accepting foreign or missing origins', async () => {
    const f = fixture(),
      token = await f.service.finish(input);
    for (const origin of [
      undefined,
      'null',
      'https://evil.example.test',
      'https://app.example.test.evil.test',
    ]) {
      await expect(f.service.authenticate(token, 'POST', origin)).rejects.toThrow('Same-origin');
      await expect(f.service.logout(token, origin)).rejects.toThrow('Same-origin');
    }
    await expect(
      f.service.authenticate(token, 'POST', 'https://app.example.test')
    ).resolves.toBeDefined();
    await f.service.logout(token, 'https://app.example.test');
    await expect(f.service.authenticate(token, 'GET')).rejects.toThrow('revoked');
    await f.service.logout(token, 'https://app.example.test');
    const next = await f.service.finish(input);
    f.advance(3600000);
    await expect(f.service.authenticate(next, 'GET')).rejects.toThrow('expired');
  });
  it('fails closed on storage outages and missing configuration', async () => {
    const f = fixture(),
      token = await f.service.finish(input);
    vi.spyOn(f.sessions, 'find').mockRejectedValue(new Error('database unavailable'));
    await expect(f.service.authenticate(token, 'GET')).rejects.toThrow('database unavailable');
    const disabled = new OidcBrowserService(undefined, f.sessions, f.users as AuthStore, undefined);
    expect(disabled.enabled()).toBe(false);
    await expect(disabled.begin()).rejects.toThrow('not configured');
    await expect(disabled.authenticate(token, 'GET')).rejects.toThrow('not configured');
  });
  it('supports secure-cookie guarded API calls and rejects org switching and malformed Authorization fallback', async () => {
    const f = fixture(),
      token = await f.service.finish(input);
    const auth = {
      verifyAccessToken: vi.fn().mockRejectedValue(new Error('invalid bearer')),
    } as unknown as AuthService;
    const guard = new JwtAuthGuard(auth, f.service);
    const request = { method: 'GET', headers: { cookie: `${OIDC_SESSION_COOKIE}=${token}` } };
    expect(await guard.canActivate(context(request))).toBe(true);
    expect(request).toMatchObject({
      user: { role: 'viewer' },
      organizationId: f.user.organizationId,
    });
    await expect(
      guard.canActivate(
        context({ ...request, headers: { ...request.headers, 'x-org-id': randomUUID() } })
      )
    ).rejects.toThrow('bound');
    await expect(
      guard.canActivate(
        context({ ...request, headers: { ...request.headers, authorization: 'Basic abc' } })
      )
    ).rejects.toThrow('authentication');
    await expect(guard.canActivate(context({ ...request, method: 'POST' }))).rejects.toThrow(
      'Same-origin'
    );
    expect(auth.verifyAccessToken).not.toHaveBeenCalled();
  });
  it('rejects duplicate and malformed cookies and sets host-only secure flags', () => {
    const token = 'x'.repeat(43);
    expect(oidcCookieValue(`${OIDC_SESSION_COOKIE}=${token}`, OIDC_SESSION_COOKIE)).toBe(token);
    expect(
      oidcCookieValue(
        `${OIDC_SESSION_COOKIE}=${token}; ${OIDC_SESSION_COOKIE}=${token}`,
        OIDC_SESSION_COOKIE
      )
    ).toBeUndefined();
    expect(oidcCookieValue(`${OIDC_SESSION_COOKIE}=%`, OIDC_SESSION_COOKIE)).toBeUndefined();
    expect(oidcCookie(OIDC_SESSION_COOKIE, token, 3600)).toContain(
      'Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=3600'
    );
  });
  it('serves login, callback and logout over actual HTTP without putting session tokens in URLs', async () => {
    const f = fixture();
    class TestModule {}
    Module({
      imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }])],
      controllers: [OidcController],
      providers: [
        {
          provide: createRequire(import.meta.url)(
            '../../../dist/modules/auth/oidc-browser.service.js'
          ).OidcBrowserService,
          useValue: f.service,
        },
      ],
    })(TestModule);
    const app = await NestFactory.create(TestModule, { logger: false });
    app.setGlobalPrefix('api/v1');
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    try {
      const login = await fetch(base + '/api/v1/auth/oidc/login', { redirect: 'manual' });
      expect(login.status).toBe(302);
      expect(login.headers.get('set-cookie')).toContain('HttpOnly; Secure; SameSite=Lax');
      const denied = await fetch(base + '/api/v1/auth/oidc/callback?state=x&code=y', {
        redirect: 'manual',
      });
      expect(denied.status).toBe(401);
      const callback = await fetch(
        base + '/api/v1/auth/oidc/callback?state=' + input.state + '&code=fixture',
        {
          redirect: 'manual',
          headers: { Cookie: `${OIDC_BINDING_COOKIE}=${input.browserBinding}` },
        }
      );
      expect(callback.status).toBe(303);
      expect(callback.headers.get('location')).toBe('/dashboard');
      expect(callback.headers.get('cache-control')).toBe('no-store');
      expect(callback.headers.get('referrer-policy')).toBe('no-referrer');
      const session = required(
        required(
          callback.headers.getSetCookie().find((c) => c.startsWith(OIDC_SESSION_COOKIE + '='))
        ).split(';')[0]
      );
      const token = required(oidcCookieValue(session, OIDC_SESSION_COOKIE));
      await expect(f.service.authenticate(token, 'GET')).resolves.toBeDefined();
      expect(
        (
          await fetch(base + '/api/v1/auth/oidc/logout', {
            method: 'POST',
            headers: { Cookie: session, Origin: 'https://evil.test' },
          })
        ).status
      ).toBe(403);
      const logout = await fetch(base + '/api/v1/auth/oidc/logout', {
        method: 'POST',
        headers: { Cookie: session, Origin: 'https://app.example.test' },
      });
      expect(logout.status).toBe(200);
      expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');
      await expect(f.service.authenticate(token, 'GET')).rejects.toThrow('revoked');
    } finally {
      await app.close();
    }
  });
});
