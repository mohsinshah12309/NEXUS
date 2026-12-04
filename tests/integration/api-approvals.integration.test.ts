import 'reflect-metadata';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { config as loadEnv } from 'dotenv';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ApprovalAnalyticsResponse,
  ApprovalRequestResponse,
  ApprovalTemplateResponse,
  AuthTokenResponse,
  BulkApprovalDecisionResponse,
  OrganizationInviteCreatedResponse,
} from '@nexus/contracts';
import {
  type PostgresClientHandle,
  auditLogs,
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
  'NEXUS API Phase 25 live Human Approval Workflow & Audit integration',
  () => {
    let baseUrl = '';
    let closeApp: (() => Promise<void>) | undefined;
    let pgClient: PostgresClientHandle | undefined;
    const createdOrgIds: string[] = [];

    beforeAll(async () => {
      pgClient = createPostgresClient(getPostgresConfigFromEnv(process.env, 'relational'));
      const migrationsFolder = path.resolve(process.cwd(), 'packages/shared/drizzle');
      await runPostgresMigrations(pgClient.db, migrationsFolder);

      const appUrl = pathToFileURL(path.resolve(process.cwd(), 'apps/api/dist/app.js')).href;
      const { createApiApp } = (await import(appUrl)) as typeof AppFactoryModule;
      const app = await createApiApp(undefined, { quiet: true });
      await app.listen(0, '127.0.0.1');

      const address = app.getHttpServer().address() as AddressInfo | null;
      if (address === null) {
        throw new Error('Failed to bind HTTP test server');
      }
      baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
      closeApp = async (): Promise<void> => {
        await app.close();
      };
    }, 60_000);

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

    it('creates pending approval, enforces executions:approve RBAC, decides approval, and persists audit trail', async () => {
      const nonce = crypto.randomUUID().slice(0, 8);
      const password = 'Phase25!StrongPassword';

      const admin = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: `p25-admin-${nonce}@nexus.dev`,
              password,
              organizationName: `Phase 25 Org ${nonce}`,
            }),
          })
        ).json()
      );
      createdOrgIds.push(admin.user.organizationId);

      // Invite developer (lacks executions:approve) and approver (has executions:approve)
      const devInviteRes = await fetch(
        `${baseUrl}/organizations/${admin.user.organizationId}/invites`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${admin.accessToken}`,
          },
          body: JSON.stringify({ email: `p25-dev-${nonce}@nexus.dev`, role: 'developer' }),
        }
      );
      const devInvite = OrganizationInviteCreatedResponse.parse(await devInviteRes.json());
      const devUser = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: `p25-dev-${nonce}@nexus.dev`,
              password,
              organizationId: admin.user.organizationId,
            }),
          })
        ).json()
      );
      await fetch(`${baseUrl}/organizations/invites/accept`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devUser.accessToken}`,
        },
        body: JSON.stringify({ token: devInvite.inviteToken }),
      });

      const executionId = crypto.randomUUID();
      const createRes = await fetch(`${baseUrl}/approvals`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${admin.accessToken}`,
        },
        body: JSON.stringify({
          executionId,
          action: 'rollback-deployment',
          reason: 'Mitigate checkout latency regression',
          riskLevel: 'high',
          proposedBy: 'remediation-agent-01',
          context: {
            whatAction: 'Rollback checkout-service to rev-41',
            why: 'DB connection pool exhaustion',
            system: 'checkout-service',
            evidence: ['FATAL remaining connection slots'],
            permissionsRequired: ['executions:approve'],
          },
        }),
      });
      expect(createRes.status).toBe(201);
      const created = ApprovalRequestResponse.parse(await createRes.json());
      expect(created.status).toBe('pending');

      const pendingRes = await fetch(`${baseUrl}/approvals/pending`, {
        headers: { Authorization: `Bearer ${admin.accessToken}` },
      });
      expect(pendingRes.status).toBe(200);
      const pendingBody = (await pendingRes.json()) as {
        readonly items: readonly unknown[];
      };
      expect(pendingBody.items.length).toBeGreaterThanOrEqual(1);

      // Developer cannot approve -> 403
      const forbiddenRes = await fetch(`${baseUrl}/approvals/${created.id}/decision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devUser.accessToken}`,
        },
        body: JSON.stringify({ decision: 'approve', comment: 'Should be forbidden' }),
      });
      expect(forbiddenRes.status).toBe(403);

      // Admin approves -> 200 and immutable audit log entry written
      const approveRes = await fetch(`${baseUrl}/approvals/${created.id}/decision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${admin.accessToken}`,
        },
        body: JSON.stringify({ decision: 'approve', comment: 'Approved by SRE on-call' }),
      });
      expect(approveRes.status).toBe(200);
      const approved = ApprovalRequestResponse.parse(await approveRes.json());
      expect(approved.status).toBe('approved');
      expect(approved.decidedBy).toBe(admin.user.id);

      if (pgClient === undefined) {
        throw new Error('Expected live Postgres client');
      }
      const logs = await pgClient.db
        .select({ action: auditLogs.action })
        .from(auditLogs)
        .where(eq(auditLogs.organizationId, admin.user.organizationId));
      const actions = logs.map((entry) => entry.action);
      expect(actions).toContain('APPROVAL_REQUESTED');
      expect(actions).toContain('APPROVAL_APPROVED');

      // Phase 26: GET /approvals/:id details + audit decisionHistory, revoke, bulk low-risk, templates & analytics
      const detailsRes = await fetch(`${baseUrl}/approvals/${created.id}`, {
        headers: { Authorization: `Bearer ${admin.accessToken}` },
      });
      expect(detailsRes.status).toBe(200);
      const details = ApprovalRequestResponse.parse(await detailsRes.json());
      expect(details.decisionHistory?.length).toBeGreaterThanOrEqual(2);

      const templatesRes = await fetch(`${baseUrl}/approvals/templates`, {
        headers: { Authorization: `Bearer ${admin.accessToken}` },
      });
      expect(templatesRes.status).toBe(200);
      const templatesBody = (await templatesRes.json()) as {
        readonly items: readonly unknown[];
      };
      expect(templatesBody.items.length).toBeGreaterThanOrEqual(3);
      ApprovalTemplateResponse.parse(templatesBody.items[0]);

      // Create 2 low-risk approvals for bulk-decision + 1 pending approval to revoke
      const lowA = ApprovalRequestResponse.parse(
        await (
          await fetch(`${baseUrl}/approvals`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${admin.accessToken}`,
            },
            body: JSON.stringify({
              executionId,
              action: 'scale-resource',
              reason: 'Low-risk scale 1',
              riskLevel: 'low',
              proposedBy: 'agent-scale',
            }),
          })
        ).json()
      );
      const lowB = ApprovalRequestResponse.parse(
        await (
          await fetch(`${baseUrl}/approvals`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${admin.accessToken}`,
            },
            body: JSON.stringify({
              executionId,
              action: 'scale-resource',
              reason: 'Low-risk scale 2',
              riskLevel: 'low',
              proposedBy: 'agent-scale',
            }),
          })
        ).json()
      );

      const bulkRes = await fetch(`${baseUrl}/approvals/bulk-decision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${admin.accessToken}`,
        },
        body: JSON.stringify({
          approvalIds: [lowA.id, lowB.id],
          decision: 'approve',
          comment: 'Bulk low-risk approved',
        }),
      });
      expect(bulkRes.status).toBe(200);
      const bulk = BulkApprovalDecisionResponse.parse(await bulkRes.json());
      expect(bulk.updatedCount).toBe(2);

      const revokeTarget = ApprovalRequestResponse.parse(
        await (
          await fetch(`${baseUrl}/approvals`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${admin.accessToken}`,
            },
            body: JSON.stringify({
              executionId,
              action: 'restart-service',
              reason: 'To be revoked',
              riskLevel: 'high',
              proposedBy: 'agent-remediate',
            }),
          })
        ).json()
      );
      const revokeRes = await fetch(`${baseUrl}/approvals/${revokeTarget.id}/revoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${admin.accessToken}`,
        },
        body: JSON.stringify({ reason: 'Incident resolved before execution' }),
      });
      expect(revokeRes.status).toBe(200);
      const revoked = ApprovalRequestResponse.parse(await revokeRes.json());
      expect(revoked.status).toBe('revoked');

      const analyticsRes = await fetch(`${baseUrl}/approvals/analytics`, {
        headers: { Authorization: `Bearer ${admin.accessToken}` },
      });
      expect(analyticsRes.status).toBe(200);
      const analytics = ApprovalAnalyticsResponse.parse(await analyticsRes.json());
      expect(analytics.totalCount).toBe(4);
      expect(analytics.statusCounts.approved).toBe(3);
      expect(analytics.statusCounts.revoked).toBe(1);
    }, 60_000);
  }
);
