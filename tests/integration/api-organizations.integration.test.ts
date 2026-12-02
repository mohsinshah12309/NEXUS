import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { config as loadEnv } from 'dotenv';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AuthTokenResponse,
  OrganizationInviteCreatedResponse,
  OrganizationInviteResponse,
  OrganizationMemberResponse,
  OrganizationResponse,
} from '@nexus/contracts';
import {
  type PostgresClientHandle,
  createPostgresClient,
  disconnectPostgres,
  getPostgresConfigFromEnv,
  organizations,
  runPostgresMigrations,
} from '@nexus/shared';

import type * as AppFactoryModule from '../../apps/api/src/app';

loadEnv({ path: path.resolve(process.cwd(), '.env') });

const hasLivePostgres =
  typeof process.env['DATABASE_URL'] === 'string' &&
  process.env['DATABASE_URL'].trim().length > 0 &&
  typeof process.env['JWT_SECRET'] === 'string' &&
  process.env['JWT_SECRET'].trim().length > 0;

describe.runIf(hasLivePostgres)('NEXUS API Phase 11 live multi-tenancy integration', () => {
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

  it('should isolate organizations, allow owner org creation + settings + email invites, and deny cross-tenant access', async () => {
    const unauth = await fetch(`${baseUrl}/organizations`);
    expect(unauth.status).toBe(401);

    const suffix = Date.now().toString(36);
    const password = 'Phase11!StrongPassword';

    // 1. Register User A (Org A) and User B (Org B)
    const userAReg = AuthTokenResponse.parse(
      await (
        await fetch(`${baseUrl}/auth/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            email: `p11-owner-a-${suffix}@nexus.dev`,
            password,
            organizationName: `Phase 11 Org A ${suffix}`,
          }),
        })
      ).json()
    );
    const orgAId = userAReg.user.organizationId;
    createdOrgIds.push(orgAId);

    const userBReg = AuthTokenResponse.parse(
      await (
        await fetch(`${baseUrl}/auth/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            email: `p11-owner-b-${suffix}@nexus.dev`,
            password,
            organizationName: `Phase 11 Org B ${suffix}`,
          }),
        })
      ).json()
    );
    const orgBId = userBReg.user.organizationId;
    createdOrgIds.push(orgBId);

    // 2. User A cannot access Org B data (neither directly nor via spoofed X-Org-Id)
    expect(
      (
        await fetch(`${baseUrl}/organizations/${orgBId}`, {
          headers: { Authorization: `Bearer ${userAReg.accessToken}` },
        })
      ).status
    ).toBe(403);

    expect(
      (
        await fetch(`${baseUrl}/organizations/${orgBId}`, {
          headers: {
            Authorization: `Bearer ${userAReg.accessToken}`,
            'X-Org-Id': orgBId,
          },
        })
      ).status
    ).toBe(403);

    expect(
      (
        await fetch(`${baseUrl}/organizations/${orgBId}/settings`, {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            Authorization: `Bearer ${userAReg.accessToken}`,
          },
          body: JSON.stringify({ monthlyBudgetUsd: 9999 }),
        })
      ).status
    ).toBe(403);

    // 3. User A creates a secondary organization with owner assignment and switches via X-Org-Id
    const secondaryCreateRes = await fetch(`${baseUrl}/organizations`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${userAReg.accessToken}`,
      },
      body: JSON.stringify({
        name: `Phase 11 Org A2 ${suffix}`,
        plan: 'starter',
        settings: {
          monthlyBudgetUsd: 750,
          retentionDays: 90,
          allowedRegions: ['us-east-1'],
        },
      }),
    });
    expect(secondaryCreateRes.status).toBe(201);
    const orgA2 = OrganizationResponse.parse(await secondaryCreateRes.json());
    createdOrgIds.push(orgA2.id);

    const myOrgsRes = await fetch(`${baseUrl}/organizations`, {
      headers: { Authorization: `Bearer ${userAReg.accessToken}` },
    });
    expect(myOrgsRes.status).toBe(200);
    const myOrgs = (await myOrgsRes.json()) as Array<{ id: string }>;
    const myOrgIds = myOrgs.map((org) => org.id);
    expect(myOrgIds).toContain(orgAId);
    expect(myOrgIds).toContain(orgA2.id);
    expect(myOrgIds).not.toContain(orgBId);

    // Accessing Org A2 requires X-Org-Id tenant context switch; User B stays blocked
    expect(
      (
        await fetch(`${baseUrl}/organizations/${orgA2.id}`, {
          headers: { Authorization: `Bearer ${userAReg.accessToken}` },
        })
      ).status
    ).toBe(403);

    const orgA2Fetch = await fetch(`${baseUrl}/organizations/${orgA2.id}`, {
      headers: {
        Authorization: `Bearer ${userAReg.accessToken}`,
        'X-Org-Id': orgA2.id,
      },
    });
    expect(orgA2Fetch.status).toBe(200);
    expect(OrganizationResponse.parse(await orgA2Fetch.json()).id).toBe(orgA2.id);

    expect(
      (
        await fetch(`${baseUrl}/organizations/${orgA2.id}`, {
          headers: {
            Authorization: `Bearer ${userBReg.accessToken}`,
            'X-Org-Id': orgA2.id,
          },
        })
      ).status
    ).toBe(403);

    // 4. Update organization settings on Org A
    const patchSettingsRes = await fetch(`${baseUrl}/organizations/${orgAId}/settings`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${userAReg.accessToken}`,
      },
      body: JSON.stringify({
        monthlyBudgetUsd: 2500,
        retentionDays: 180,
        allowedRegions: ['us-east-1', 'eu-central-1'],
      }),
    });
    expect(patchSettingsRes.status).toBe(200);
    const updatedOrgA = OrganizationResponse.parse(await patchSettingsRes.json());
    expect(updatedOrgA.settings).toEqual({
      monthlyBudgetUsd: 2500,
      retentionDays: 180,
      allowedRegions: ['us-east-1', 'eu-central-1'],
    });

    // 5. Invite User B into Org A by email and accept invite
    const inviteRes = await fetch(`${baseUrl}/organizations/${orgAId}/invites`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${userAReg.accessToken}`,
      },
      body: JSON.stringify({
        email: userBReg.user.email,
        role: 'developer',
      }),
    });
    expect(inviteRes.status).toBe(201);
    const createdInvite = OrganizationInviteCreatedResponse.parse(await inviteRes.json());

    const listInvitesRes = await fetch(`${baseUrl}/organizations/${orgAId}/invites`, {
      headers: { Authorization: `Bearer ${userAReg.accessToken}` },
    });
    expect(listInvitesRes.status).toBe(200);
    const listedInvites = OrganizationInviteResponse.array().parse(await listInvitesRes.json());
    expect(listedInvites.some((inv) => inv.id === createdInvite.id)).toBe(true);

    const acceptRes = await fetch(`${baseUrl}/organizations/invites/accept`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${userBReg.accessToken}`,
      },
      body: JSON.stringify({ token: createdInvite.inviteToken }),
    });
    expect(acceptRes.status).toBe(200);
    const membership = OrganizationMemberResponse.parse(await acceptRes.json());
    expect(membership.organizationId).toBe(orgAId);
    expect(membership.role).toBe('developer');

    // User B can now read Org A with X-Org-Id, but cannot mutate admin-only settings (403 RolesGuard)
    const userBReadsOrgA = await fetch(`${baseUrl}/organizations/${orgAId}`, {
      headers: {
        Authorization: `Bearer ${userBReg.accessToken}`,
        'X-Org-Id': orgAId,
      },
    });
    expect(userBReadsOrgA.status).toBe(200);

    const userBMutatesOrgA = await fetch(`${baseUrl}/organizations/${orgAId}/settings`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${userBReg.accessToken}`,
        'X-Org-Id': orgAId,
      },
      body: JSON.stringify({ retentionDays: 7 }),
    });
    expect(userBMutatesOrgA.status).toBe(403);

    // Replaying already accepted token fails with 409 Conflict
    const replayAcceptRes = await fetch(`${baseUrl}/organizations/invites/accept`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${userBReg.accessToken}`,
      },
      body: JSON.stringify({ token: createdInvite.inviteToken }),
    });
    expect(replayAcceptRes.status).toBe(409);
  });
});
