import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { config as loadEnv } from 'dotenv';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AgentResponse,
  AuditLogResponse,
  AuthTokenResponse,
  OrgUserResponse,
  UserPermissionsResponse,
  UserRolesResponse,
} from '@nexus/contracts';
import {
  ALL_PERMISSIONS,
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

describe.runIf(hasLivePostgres)(
  'NEXUS API Phase 12 live RBAC & User Management integration',
  () => {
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

    it('should enforce RBAC permissions (viewer cannot POST /agents, approver can POST /executions/approve), support multi-role assignment, and audit log failures', async () => {
      const suffix = Date.now().toString(36);
      const password = 'Phase12!StrongPassword';

      // 1. Register Org A admin and Org A viewer
      const adminReg = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: `p12-admin-${suffix}@nexus.dev`,
              password,
              organizationName: `Phase 12 Org A ${suffix}`,
            }),
          })
        ).json()
      );
      const orgAId = adminReg.user.organizationId;
      createdOrgIds.push(orgAId);

      const viewerReg = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: `p12-viewer-${suffix}@nexus.dev`,
              password,
              organizationId: orgAId,
            }),
          })
        ).json()
      );
      const viewerId = viewerReg.user.id;
      expect(viewerReg.user.role).toBe('viewer');

      // Register separate Org B admin to verify cross-tenant /users isolation
      const orgBAdminReg = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: `p12-orgb-${suffix}@nexus.dev`,
              password,
              organizationName: `Phase 12 Org B ${suffix}`,
            }),
          })
        ).json()
      );
      createdOrgIds.push(orgBAdminReg.user.organizationId);

      // 2. Acceptance Criterion: viewer CAN read /agents, CANNOT POST to /agents -> 403
      expect(
        (
          await fetch(`${baseUrl}/agents`, {
            headers: { Authorization: `Bearer ${viewerReg.accessToken}` },
          })
        ).status
      ).toBe(200);

      const viewerPostAgent = await fetch(`${baseUrl}/agents`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${viewerReg.accessToken}`,
          'X-Request-Id': `p12-deny-${suffix}`,
        },
        body: JSON.stringify({
          name: 'Unauthorized Agent',
          description: 'Should fail for viewer role',
          modelConfig: {
            provider: 'ollama',
            model: 'llama3.1:8b',
            temperature: 0.1,
            maxTokens: 1024,
          },
          budgetLimit: 10,
        }),
      });
      expect(viewerPostAgent.status).toBe(403);

      // Viewer also cannot POST to /executions/approve -> 403
      expect(
        (
          await fetch(`${baseUrl}/executions/approve`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              Authorization: `Bearer ${viewerReg.accessToken}`,
            },
            body: JSON.stringify({ decision: 'approve' }),
          })
        ).status
      ).toBe(403);

      // 3. Audit logs record permission check failures in PostgreSQL
      const auditRes = await fetch(`${baseUrl}/users/audit-logs`, {
        headers: { Authorization: `Bearer ${adminReg.accessToken}` },
      });
      expect(auditRes.status).toBe(200);
      const auditLogsList = AuditLogResponse.array().parse(await auditRes.json());
      expect(
        auditLogsList.some(
          (entry) =>
            entry.actorUserId === viewerId &&
            entry.outcome === 'denied' &&
            entry.requiredPermission === 'agents:write' &&
            entry.requestId === `p12-deny-${suffix}`
        )
      ).toBe(true);
      expect(
        auditLogsList.some(
          (entry) =>
            entry.actorUserId === viewerId &&
            entry.outcome === 'denied' &&
            entry.requiredPermission === 'executions:approve'
        )
      ).toBe(true);

      // Viewer cannot read admin audit logs -> 403
      expect(
        (
          await fetch(`${baseUrl}/users/audit-logs`, {
            headers: { Authorization: `Bearer ${viewerReg.accessToken}` },
          })
        ).status
      ).toBe(403);

      // 4. List users and verify initial roles/permissions + admin inheritance
      const listUsersRes = await fetch(`${baseUrl}/users`, {
        headers: { Authorization: `Bearer ${adminReg.accessToken}` },
      });
      expect(listUsersRes.status).toBe(200);
      const orgUsers = OrgUserResponse.array().parse(await listUsersRes.json());
      expect(orgUsers).toHaveLength(2);

      const adminPermsRes = await fetch(`${baseUrl}/users/${adminReg.user.id}/permissions`, {
        headers: { Authorization: `Bearer ${adminReg.accessToken}` },
      });
      expect(adminPermsRes.status).toBe(200);
      expect(UserPermissionsResponse.parse(await adminPermsRes.json()).permissions).toEqual(
        ALL_PERMISSIONS
      );

      // 5. Assign multi-role ['viewer', 'approver'] via UserController -> approver CAN POST /executions/approve
      const assignApproverRes = await fetch(`${baseUrl}/users/${viewerId}/roles`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${adminReg.accessToken}`,
        },
        body: JSON.stringify({ roles: ['viewer', 'approver'] }),
      });
      expect(assignApproverRes.status).toBe(200);
      expect(UserRolesResponse.parse(await assignApproverRes.json()).roles).toEqual([
        'viewer',
        'approver',
      ]);

      const rolesRes = await fetch(`${baseUrl}/users/${viewerId}/roles`, {
        headers: { Authorization: `Bearer ${viewerReg.accessToken}` },
      });
      expect(rolesRes.status).toBe(200);
      expect(
        UserRolesResponse.parse(await rolesRes.json())
          .roles.slice()
          .sort()
      ).toEqual(['approver', 'viewer']);

      const permsRes = await fetch(`${baseUrl}/users/${viewerId}/permissions`, {
        headers: { Authorization: `Bearer ${viewerReg.accessToken}` },
      });
      expect(permsRes.status).toBe(200);
      const updatedPerms = UserPermissionsResponse.parse(await permsRes.json());
      expect(updatedPerms.permissions).toContain('executions:approve');
      expect(updatedPerms.permissions).not.toContain('agents:write');

      // Acceptance Criterion: approver can POST to /executions/approve
      const approveRes = await fetch(`${baseUrl}/executions/approve`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${viewerReg.accessToken}`,
        },
        body: JSON.stringify({ decision: 'approve', comment: 'LGTM for safe rollout' }),
      });
      expect(approveRes.status).toBe(200);
      const approveBody = (await approveRes.json()) as { status: string; decidedBy: string };
      expect(approveBody.status).toBe('approved');
      expect(approveBody.decidedBy).toBe(viewerId);

      // Still lacks agents:write until given developer role
      expect(
        (
          await fetch(`${baseUrl}/agents`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              Authorization: `Bearer ${viewerReg.accessToken}`,
            },
            body: JSON.stringify({
              name: 'Still Denied',
              description: 'Approver lacks agents:write',
              modelConfig: {
                provider: 'ollama',
                model: 'llama3.1:8b',
                temperature: 0.1,
                maxTokens: 512,
              },
              budgetLimit: 10,
            }),
          })
        ).status
      ).toBe(403);

      // Promote to ['developer', 'approver'] via PUT -> can now POST /agents AND POST /executions/approve
      const promoteDevRes = await fetch(`${baseUrl}/users/${viewerId}/roles`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${adminReg.accessToken}`,
        },
        body: JSON.stringify({ roles: ['developer', 'approver'] }),
      });
      expect(promoteDevRes.status).toBe(200);

      const createAgentRes = await fetch(`${baseUrl}/agents`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${viewerReg.accessToken}`,
        },
        body: JSON.stringify({
          name: 'Triage Helper',
          description: 'Created after developer role assignment',
          modelConfig: {
            provider: 'ollama',
            model: 'llama3.1:8b',
            temperature: 0.2,
            maxTokens: 1024,
          },
          budgetLimit: 25,
        }),
      });
      expect(createAgentRes.status).toBe(201);
      const createdAgent = AgentResponse.parse(await createAgentRes.json());
      expect(createdAgent.organizationId).toBe(orgAId);

      // Developer still cannot DELETE /agents/:id, whereas admin (inheriting agents:delete) CAN
      expect(
        (
          await fetch(`${baseUrl}/agents/${createdAgent.id}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${viewerReg.accessToken}` },
          })
        ).status
      ).toBe(403);

      expect(
        (
          await fetch(`${baseUrl}/agents/${createdAgent.id}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${adminReg.accessToken}` },
          })
        ).status
      ).toBe(200);

      // 6. Cross-tenant user isolation: Org B admin cannot access or mutate Org A users
      expect(
        (
          await fetch(`${baseUrl}/users/${viewerId}/roles`, {
            headers: { Authorization: `Bearer ${orgBAdminReg.accessToken}` },
          })
        ).status
      ).toBe(404);
    }, 45_000);
  }
);
