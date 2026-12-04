import type { Mongoose } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';

import { NEXUS_COLLECTIONS, NEXUS_COLLECTION_INDEXES, ensureNexusCollections } from './collections';
import {
  DEFAULT_MAX_IDLE_TIME_MS,
  DEFAULT_MAX_POOL_SIZE,
  DEFAULT_MIN_POOL_SIZE,
  DEFAULT_MONGODB_DB_NAME,
  buildMongoConnectOptions,
  connectMongo,
  disconnectMongo,
  getMongoConfigFromEnv,
  getMongoConnectionState,
  maskMongoUri,
  pingMongo,
  registerMongoShutdownHandlers,
} from './mongo';

describe('MongoDB helper', () => {
  describe('maskMongoUri', () => {
    it('should mask username and password in standard mongodb URIs', () => {
      const masked = maskMongoUri(
        'mongodb://user123:superSecret@host1:27017,host2:27017/nexus?ssl=true'
      );
      expect(masked).toBe('mongodb://***:***@host1:27017,host2:27017/nexus?ssl=true');
    });

    it('should mask credentials in mongodb+srv URIs', () => {
      const masked = maskMongoUri('mongodb+srv://testuser:testpass@cluster0.example.invalid/nexus');
      expect(masked).toBe('mongodb+srv://***:***@cluster0.example.invalid/nexus');
    });

    it('should leave URIs without credentials unchanged', () => {
      const uri = 'mongodb://localhost:27017/nexus';
      expect(maskMongoUri(uri)).toBe(uri);
    });
  });

  describe('buildMongoConnectOptions', () => {
    it('should apply Atlas M0 pooling defaults (maxPoolSize=10, minPoolSize=2)', () => {
      const options = buildMongoConnectOptions({
        uri: 'mongodb+srv://testuser:testpass@cluster.example.invalid/nexus',
      });

      expect(options).toMatchObject({
        dbName: DEFAULT_MONGODB_DB_NAME,
        maxPoolSize: DEFAULT_MAX_POOL_SIZE,
        minPoolSize: DEFAULT_MIN_POOL_SIZE,
        maxIdleTimeMS: DEFAULT_MAX_IDLE_TIME_MS,
        tls: true,
      });
    });

    it('should enable tls when ssl=true is present in standard mongodb URI', () => {
      const options = buildMongoConnectOptions({
        uri: 'mongodb://user:pass@host1:27017/nexus?ssl=true',
      });
      expect(options.tls).toBe(true);
    });

    it('should reject empty or invalid scheme URIs', () => {
      expect(() => buildMongoConnectOptions({ uri: '   ' })).toThrow('non-empty');
      expect(() => buildMongoConnectOptions({ uri: 'postgres://localhost:5432/nexus' })).toThrow(
        'mongodb://'
      );
    });

    it('should reject invalid pool bounds', () => {
      expect(() =>
        buildMongoConnectOptions({
          uri: 'mongodb://localhost:27017/nexus',
          minPoolSize: 12,
          maxPoolSize: 10,
        })
      ).toThrow('Invalid MongoDB pool configuration');
    });
  });

  describe('getMongoConfigFromEnv', () => {
    it('should throw when MONGODB_URI is missing', () => {
      expect(() => getMongoConfigFromEnv({})).toThrow('MONGODB_URI');
    });

    it('should default dbName to nexus when MONGODB_DB_NAME is unset', () => {
      const config = getMongoConfigFromEnv({
        MONGODB_URI: 'mongodb://localhost:27017/nexus',
      });
      expect(config.dbName).toBe('nexus');
      expect(config.maxPoolSize).toBe(10);
      expect(config.minPoolSize).toBe(2);
    });
  });

  describe('connectMongo & disconnectMongo', () => {
    it('should reuse active connection when readyState is 1', async () => {
      const connect = vi.fn();
      const fakeInstance = {
        connection: { readyState: 1 },
        connect,
      } as unknown as Mongoose;

      const conn = await connectMongo({ uri: 'mongodb://localhost:27017/nexus' }, fakeInstance);

      expect(conn).toBe(fakeInstance.connection);
      expect(connect).not.toHaveBeenCalled();
    });

    it('should mask credentials if connection fails', async () => {
      const fakeInstance = {
        connection: { readyState: 0 },
        connect: vi.fn().mockRejectedValue(new Error('Authentication failed')),
      } as unknown as Mongoose;
      const silentLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

      await expect(
        connectMongo(
          {
            uri: 'mongodb://testuser:testpass@cluster.example.invalid/nexus',
            logger: silentLogger,
          },
          fakeInstance
        )
      ).rejects.toThrow('mongodb://***:***@cluster.example.invalid/nexus');
    });

    it('should skip disconnect when already disconnected and map readyState cleanly', async () => {
      const disconnect = vi.fn();
      const fakeInstance = {
        connection: { readyState: 0 },
        disconnect,
      } as unknown as Mongoose;

      expect(getMongoConnectionState(fakeInstance)).toBe('disconnected');
      await disconnectMongo(fakeInstance);
      expect(disconnect).not.toHaveBeenCalled();
    });

    it('should return false on pingMongo when not connected', async () => {
      const disconnected = { readyState: 0 } as unknown as Mongoose['connection'];
      expect(await pingMongo(disconnected)).toBe(false);
    });
  });

  describe('registerMongoShutdownHandlers', () => {
    it('should disconnect gracefully once on SIGINT and clean up listeners', async () => {
      const disconnect = vi.fn().mockResolvedValue(undefined);
      const fakeInstance = {
        connection: { readyState: 1 },
        disconnect,
      } as unknown as Mongoose;
      const silentLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

      const cleanup = registerMongoShutdownHandlers({
        signals: ['SIGINT'],
        instance: fakeInstance,
        logger: silentLogger,
        exitProcess: false,
      });

      process.emit('SIGINT', 'SIGINT');
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(disconnect).toHaveBeenCalledTimes(1);

      cleanup();
    });
  });

  describe('NEXUS_COLLECTIONS & NEXUS_COLLECTION_INDEXES', () => {
    it('should define all 9 nexus collections and compound indexes', () => {
      expect(NEXUS_COLLECTIONS).toEqual([
        'organizations',
        'users',
        'agents',
        'workflows',
        'executions',
        'execution_steps',
        'audit_logs',
        'evaluation_runs',
        'idempotency_keys',
      ]);

      for (const name of NEXUS_COLLECTIONS) {
        expect(NEXUS_COLLECTION_INDEXES[name].length).toBeGreaterThan(0);
      }
    });

    it('should throw in ensureNexusCollections when connection is inactive', async () => {
      const inactive = { readyState: 0 } as unknown as Mongoose['connection'];
      await expect(ensureNexusCollections(inactive)).rejects.toThrow('active database connection');
    });
  });
});
