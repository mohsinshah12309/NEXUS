import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { Controller, Get, UseGuards } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { config as loadEnv } from 'dotenv';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuthTokenResponse, AuthUserResponse, LogoutResponse } from '@nexus/contracts';
import {
  type AuthenticatedUser,
  type PostgresClientHandle,
  createPostgresClient,
  disconnectPostgres,
  getPostgresConfigFromEnv,
  organizations,
  runPostgresMigrations,
} from '@nexus/shared';

import type * as AppFactoryModule from '../../apps/api/src/app';
import type * as AuthModuleFile from '../../apps/api/src/modules/auth/auth.module';
import type * as CurrentUserDecoratorFile from '../../apps/api/src/modules/auth/decorators/current-user.decorator';
import type * as RolesDecoratorFile from '../../apps/api/src/modules/auth/decorators/roles.decorator';
import type * as JwtGuardFile from '../../apps/api/src/modules/auth/guards/jwt-auth.guard';
import type * as RolesGuardFile from '../../apps/api/src/modules/auth/guards/roles.guard';

loadEnv({ path: path.resolve(process.cwd(), '.env') });

const hasLivePostgres =
  typeof process.env['DATABASE_URL'] === 'string' &&
  process.env['DATABASE_URL'].trim().length > 0 &&
  typeof process.env['JWT_SECRET'] === 'string' &&
  process.env['JWT_SECRET'].trim().length > 0;

describe.runIf(hasLivePostgres)('NEXUS API Phase 10 live authentication & JWT integration', () => {
  let baseUrl = '';
  let closeApp: (() => Promise<void>) | undefined;
  let pgClient: PostgresClientHandle | undefined;
  const createdOrgIds: string[] = [];

  beforeAll(async () => {
    const pgConfig = getPostgresConfigFromEnv(process.env, 'relational');
    pgClient = createPostgresClient(pgConfig);
    const migrationsFolder = path.resolve(process.cwd(), 'packages/shared/drizzle');
    await runPostgresMigrations(pgClient.db, migrationsFolder);

    const appUrl = pathToFileURL(path.resolve(process.cwd(), 'apps/api/dist/app.js')).href;
    const { createApiApp } = (await import(appUrl)) as typeof AppFactoryModule;

    const app = await createApiApp({ CORS_ORIGINS: undefined }, { quiet: true });
    await app.listen(0, '127.0.0.1');
    const server = app.getHttpServer() as { address(): AddressInfo };
    baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
    closeApp = async (): Promise<void> => {
      await app.close();
    };
  });

  afterAll(async () => {
    if (closeApp !== undefined) {
      await closeApp();
    }

    if (pgClient !== undefined) {
      if (createdOrgIds.length > 0) {
        await pgClient.db
          .delete(organizations)
          .where(inArray(organizations.id, createdOrgIds))
          .catch(() => undefined);
      }
      await disconnectPostgres(pgClient.pool);
    }
  });

  it('should return 401 on protected GET /api/v1/auth/me without a valid Bearer access token', async () => {
    const unauthenticated = await fetch(`${baseUrl}/auth/me`);
    expect(unauthenticated.status).toBe(401);

    const malformed = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: 'Bearer not-a-real-jwt' },
    });
    expect(malformed.status).toBe(401);
  });

  it('should register, authenticate /auth/me, login, rotate & detect refresh token reuse, and logout against live PostgreSQL', async () => {
    const uniqueSuffix = Date.now().toString(36);
    const adminEmail = `phase10-admin-${uniqueSuffix}@nexus.dev`;
    const memberEmail = `phase10-member-${uniqueSuffix}@nexus.dev`;
    const password = 'Phase10!StrongPassword';

    // 1. Register organization + admin user
    const registerRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: adminEmail,
        password,
        organizationName: `Phase 10 Org ${uniqueSuffix}`,
      }),
    });

    expect(registerRes.status).toBe(201);
    const registerJson = AuthTokenResponse.parse(await registerRes.json());
    createdOrgIds.push(registerJson.user.organizationId);
    expect(registerJson.user.email).toBe(adminEmail);
    expect(registerJson.user.role).toBe('admin');
    expect(registerJson.expiresIn).toBe(900);
    expect(registerJson.refreshExpiresIn).toBe(604800);

    // 2. Refresh token must NOT work as a Bearer access token
    const refreshAsAccess = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${registerJson.refreshToken}` },
    });
    expect(refreshAsAccess.status).toBe(401);

    // 3. Protected GET /auth/me returns authenticated user
    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${registerJson.accessToken}` },
    });
    expect(meRes.status).toBe(200);
    const meJson = AuthUserResponse.parse(await meRes.json());
    expect(meJson.id).toBe(registerJson.user.id);
    expect(meJson.email).toBe(adminEmail);

    // 4. Register viewer into the same org and verify duplicate 409 conflict
    const memberRegisterRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: memberEmail,
        password,
        organizationId: registerJson.user.organizationId,
      }),
    });
    expect(memberRegisterRes.status).toBe(201);
    const memberJson = AuthTokenResponse.parse(await memberRegisterRes.json());
    expect(memberJson.user.role).toBe('viewer');

    const duplicateRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: memberEmail,
        password,
        organizationId: registerJson.user.organizationId,
      }),
    });
    expect(duplicateRes.status).toBe(409);

    // 5. Login failure & success
    const badLoginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: adminEmail,
        password: 'WrongPassword!123',
      }),
    });
    expect(badLoginRes.status).toBe(401);

    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: adminEmail,
        password,
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginJson = AuthTokenResponse.parse(await loginRes.json());

    // 6. Refresh token rotation
    const refreshRes = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: loginJson.refreshToken }),
    });
    expect(refreshRes.status).toBe(200);
    const rotatedJson = AuthTokenResponse.parse(await refreshRes.json());
    expect(rotatedJson.refreshToken).not.toBe(loginJson.refreshToken);

    // 7. Replaying rotated token invalidates the family (reuse detection)
    const replayRes = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: loginJson.refreshToken }),
    });
    expect(replayRes.status).toBe(401);

    const revokedChildRes = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: rotatedJson.refreshToken }),
    });
    expect(revokedChildRes.status).toBe(401);

    // 8. Logout revokes active refresh token
    const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${registerJson.accessToken}`,
      },
      body: JSON.stringify({ refreshToken: registerJson.refreshToken }),
    });
    expect(logoutRes.status).toBe(200);
    const logoutJson = LogoutResponse.parse(await logoutRes.json());
    expect(logoutJson.revokedCount).toBe(1);

    const refreshAfterLogout = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: registerJson.refreshToken }),
    });
    expect(refreshAfterLogout.status).toBe(401);
  });

  it('should enforce 5 requests per 15 minutes rate limiting and RolesGuard HTTP access control', async () => {
    const authModuleUrl = pathToFileURL(
      path.resolve(process.cwd(), 'apps/api/dist/modules/auth/auth.module.js')
    ).href;
    const currentUserUrl = pathToFileURL(
      path.resolve(process.cwd(), 'apps/api/dist/modules/auth/decorators/current-user.decorator.js')
    ).href;
    const rolesDecoratorUrl = pathToFileURL(
      path.resolve(process.cwd(), 'apps/api/dist/modules/auth/decorators/roles.decorator.js')
    ).href;
    const jwtGuardUrl = pathToFileURL(
      path.resolve(process.cwd(), 'apps/api/dist/modules/auth/guards/jwt-auth.guard.js')
    ).href;
    const rolesGuardUrl = pathToFileURL(
      path.resolve(process.cwd(), 'apps/api/dist/modules/auth/guards/roles.guard.js')
    ).href;
    const appFactoryUrl = pathToFileURL(path.resolve(process.cwd(), 'apps/api/dist/app.js')).href;

    const { AuthModule } = (await import(authModuleUrl)) as typeof AuthModuleFile;
    const { CurrentUser } = (await import(currentUserUrl)) as typeof CurrentUserDecoratorFile;
    const { Roles } = (await import(rolesDecoratorUrl)) as typeof RolesDecoratorFile;
    const { JwtAuthGuard } = (await import(jwtGuardUrl)) as typeof JwtGuardFile;
    const { RolesGuard } = (await import(rolesGuardUrl)) as typeof RolesGuardFile;
    const { configureApiApp } = (await import(appFactoryUrl)) as typeof AppFactoryModule;

    const { Module } = await import('@nestjs/common');

    class RbacProbeController {
      getAdminResource(user: AuthenticatedUser): {
        readonly ok: boolean;
        readonly email: string;
        readonly role: string;
      } {
        return { ok: true, email: user.email, role: user.role };
      }
    }

    const adminDescriptor = Object.getOwnPropertyDescriptor(
      RbacProbeController.prototype,
      'getAdminResource'
    );
    if (adminDescriptor === undefined) {
      throw new Error('Missing RbacProbeController method descriptor');
    }

    Controller('rbac-probe')(RbacProbeController);
    UseGuards(JwtAuthGuard, RolesGuard)(RbacProbeController);
    Get('admin')(RbacProbeController.prototype, 'getAdminResource', adminDescriptor);
    Roles('admin')(RbacProbeController.prototype, 'getAdminResource', adminDescriptor);
    CurrentUser()(RbacProbeController.prototype, 'getAdminResource', 0);
    Reflect.defineMetadata(
      'design:paramtypes',
      [Object],
      RbacProbeController.prototype,
      'getAdminResource'
    );

    class ProbeAppModule {}
    Module({
      imports: [AuthModule],
      controllers: [RbacProbeController],
    })(ProbeAppModule);

    const probeApp = await NestFactory.create(ProbeAppModule, { logger: false });
    configureApiApp(probeApp, { quiet: true });
    await probeApp.listen(0, '127.0.0.1');

    try {
      const server = probeApp.getHttpServer() as { address(): AddressInfo };
      const probeBaseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
      const uniqueSuffix = `${Date.now().toString(36)}-probe`;

      // Register admin + viewer
      const adminReg = AuthTokenResponse.parse(
        await (
          await fetch(`${probeBaseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: `probe-admin-${uniqueSuffix}@nexus.dev`,
              password: 'Probe!StrongPassword1',
              organizationName: `Probe Org ${uniqueSuffix}`,
            }),
          })
        ).json()
      );
      createdOrgIds.push(adminReg.user.organizationId);

      const viewerReg = AuthTokenResponse.parse(
        await (
          await fetch(`${probeBaseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: `probe-viewer-${uniqueSuffix}@nexus.dev`,
              password: 'Probe!StrongPassword1',
              organizationId: adminReg.user.organizationId,
            }),
          })
        ).json()
      );

      // Verify RolesGuard over live HTTP
      expect((await fetch(`${probeBaseUrl}/rbac-probe/admin`)).status).toBe(401);
      expect(
        (
          await fetch(`${probeBaseUrl}/rbac-probe/admin`, {
            headers: { Authorization: `Bearer ${viewerReg.accessToken}` },
          })
        ).status
      ).toBe(403);

      const adminProbeRes = await fetch(`${probeBaseUrl}/rbac-probe/admin`, {
        headers: { Authorization: `Bearer ${adminReg.accessToken}` },
      });
      expect(adminProbeRes.status).toBe(200);
      expect(await adminProbeRes.json()).toEqual({
        ok: true,
        email: adminReg.user.email,
        role: 'admin',
      });

      // Verify 5 requests per 15 min rate limit on POST /auth/login
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const res = await fetch(`${probeBaseUrl}/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            email: adminReg.user.email,
            password: 'WrongPassword!Attempt',
          }),
        });
        expect(res.status).toBe(401);
        expect(res.headers.get('x-ratelimit-limit')).toBe('5');
      }

      const rateLimited = await fetch(`${probeBaseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: adminReg.user.email,
          password: 'WrongPassword!Attempt',
        }),
      });
      expect(rateLimited.status).toBe(429);
      expect(Number(rateLimited.headers.get('retry-after'))).toBeGreaterThan(0);
    } finally {
      await probeApp.close();
    }
  });
});
