/**
 * Live MongoDB Atlas connectivity and collection verification script.
 * Usage: npx tsx scripts/verify-mongo.ts
 */

import path from 'node:path';

import { config as loadEnv } from 'dotenv';

import {
  connectMongo,
  disconnectMongo,
  ensureNexusCollections,
  getMongoConfigFromEnv,
  maskMongoUri,
  pingMongo,
  registerMongoShutdownHandlers,
} from '@nexus/shared';

async function main(): Promise<void> {
  loadEnv({ path: path.resolve(process.cwd(), '.env') });
  const unregisterShutdown = registerMongoShutdownHandlers();

  try {
    const config = getMongoConfigFromEnv(process.env);
    const connection = await connectMongo(config);
    const healthy = await pingMongo(connection);

    if (!healthy) {
      throw new Error('MongoDB Atlas ping did not return ok=1');
    }

    const collections = await ensureNexusCollections(connection);
    // eslint-disable-next-line no-console
    console.log(
      JSON.stringify({
        status: 'connected',
        uri: maskMongoUri(config.uri),
        database: connection.name,
        collectionsEnsured: collections,
      })
    );
  } finally {
    unregisterShutdown();
    await disconnectMongo();
  }
}

main().catch((error: unknown): void => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('MongoDB verification failed:', message);
  process.exit(1);
});
