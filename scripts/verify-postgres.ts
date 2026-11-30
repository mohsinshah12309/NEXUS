/**
 * Live PostgreSQL connectivity, pgvector, and Drizzle migration verification script.
 * Usage: npx tsx scripts/verify-postgres.ts
 */

import path from 'node:path';

import { config as loadEnv } from 'dotenv';

import {
  createPostgresClient,
  disconnectPostgres,
  enablePgVector,
  getPostgresConfigFromEnv,
  maskPostgresUri,
  pingPostgres,
  registerPostgresShutdownHandlers,
  runPostgresMigrations,
} from '@nexus/shared';

async function main(): Promise<void> {
  loadEnv({ path: path.resolve(process.cwd(), '.env') });

  const config = getPostgresConfigFromEnv(process.env, 'relational');
  const { pool, db } = createPostgresClient(config);
  const unregisterShutdown = registerPostgresShutdownHandlers(pool);

  try {
    const healthy = await pingPostgres(pool);
    if (!healthy) {
      throw new Error('PostgreSQL ping did not return ok=1');
    }

    const pgvectorEnabled = await enablePgVector(pool);
    const migrationsFolder = path.resolve(process.cwd(), 'packages/shared/drizzle');
    await runPostgresMigrations(db, migrationsFolder);

    // eslint-disable-next-line no-console
    console.log(
      JSON.stringify({
        status: 'connected',
        uri: maskPostgresUri(config.connectionString),
        pgvectorEnabled,
        migrationsApplied: true,
      })
    );
  } finally {
    unregisterShutdown();
    await disconnectPostgres(pool);
  }
}

main().catch((error: unknown): void => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('PostgreSQL verification failed:', message);
  process.exit(1);
});
