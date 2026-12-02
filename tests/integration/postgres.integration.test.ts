import path from 'node:path';

import { config as loadEnv } from 'dotenv';
import { afterAll, describe, expect, it } from 'vitest';

import {
  createPostgresClient,
  disconnectPostgres,
  enablePgVector,
  getPostgresConfigFromEnv,
  pingPostgres,
  runPostgresMigrations,
} from '@nexus/shared';

loadEnv({ path: path.resolve(process.cwd(), '.env') });

const hasLivePostgresUri =
  typeof process.env['DATABASE_URL'] === 'string' && process.env['DATABASE_URL'].trim().length > 0;

describe.runIf(hasLivePostgresUri)('PostgreSQL live integration', () => {
  const clientRef: { current?: ReturnType<typeof createPostgresClient> } = {};

  afterAll(async () => {
    if (clientRef.current !== undefined) {
      await disconnectPostgres(clientRef.current.pool);
    }
  });

  it('should connect to PostgreSQL, ping, run Drizzle migrations, and verify Phase 4 tables', async () => {
    const config = getPostgresConfigFromEnv(process.env, 'relational');
    const client = createPostgresClient(config);
    clientRef.current = client;

    expect(await pingPostgres(client.pool)).toBe(true);
    await enablePgVector(client.pool);

    const migrationsFolder = path.resolve(process.cwd(), 'packages/shared/drizzle');
    await runPostgresMigrations(client.db, migrationsFolder);

    const tablesResult = await client.pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'`
    );
    const tableNames = new Set(tablesResult.rows.map((row) => row.table_name));

    for (const expectedTable of [
      'organizations',
      'users',
      'roles',
      'agent_versions',
      'workflow_versions',
      'refresh_tokens',
      'organization_members',
      'organization_invites',
      'permissions',
      'role_permissions',
      'user_roles',
      'audit_logs',
      'agents',
      'agent_tool_permissions',
      'agent_credentials',
    ]) {
      expect(tableNames.has(expectedTable)).toBe(true);
    }

    await disconnectPostgres(client.pool);
  });
});
