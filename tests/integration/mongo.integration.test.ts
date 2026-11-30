import path from 'node:path';

import { config as loadEnv } from 'dotenv';
import { afterAll, describe, expect, it } from 'vitest';

import {
  NEXUS_COLLECTIONS,
  connectMongo,
  disconnectMongo,
  ensureNexusCollections,
  getMongoConfigFromEnv,
  getMongoConnectionState,
  pingMongo,
} from '@nexus/shared';

loadEnv({ path: path.resolve(process.cwd(), '.env') });

const hasLiveMongoUri =
  typeof process.env['MONGODB_URI'] === 'string' && process.env['MONGODB_URI'].trim().length > 0;

describe.runIf(hasLiveMongoUri)('MongoDB Atlas live integration', () => {
  afterAll(async () => {
    await disconnectMongo();
  });

  it('should connect to MongoDB Atlas, ping, ensure all 8 nexus collections, and disconnect cleanly', async () => {
    const mongoConfig = getMongoConfigFromEnv(process.env);
    const connection = await connectMongo(mongoConfig);

    expect(getMongoConnectionState()).toBe('connected');
    expect(connection.name).toBe('nexus');

    const pingOk = await pingMongo(connection);
    expect(pingOk).toBe(true);

    const ensured = await ensureNexusCollections(connection);
    expect(ensured).toEqual(NEXUS_COLLECTIONS);

    const db = connection.db;
    expect(db).toBeDefined();
    if (db === undefined) {
      throw new Error('Expected active MongoDB db handle');
    }

    const collections = await db.listCollections({}, { nameOnly: true }).toArray();
    const collectionNames = new Set(collections.map((c) => c.name));

    for (const expectedName of NEXUS_COLLECTIONS) {
      expect(collectionNames.has(expectedName)).toBe(true);
    }

    await disconnectMongo();
    expect(getMongoConnectionState()).toBe('disconnected');
  });
});
