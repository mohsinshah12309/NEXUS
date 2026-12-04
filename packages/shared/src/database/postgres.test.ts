import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_PG_CONNECT_TIMEOUT_MS,
  DEFAULT_PG_IDLE_TIMEOUT_MS,
  DEFAULT_PG_MAX_CONNECTIONS,
  DEFAULT_PG_MIN_CONNECTIONS,
  buildPostgresPoolConfig,
  disconnectPostgres,
  enablePgVector,
  getPostgresConfigFromEnv,
  maskPostgresUri,
  pingPostgres,
  registerPostgresShutdownHandlers,
  shouldUsePostgresSsl,
} from './postgres';
import { relationalSchema } from './schema';

describe('PostgreSQL helper & Drizzle schema', () => {
  describe('maskPostgresUri', () => {
    it('should redact credentials in postgresql and postgres URIs', () => {
      expect(maskPostgresUri('postgresql://pguser:pgpass@db.example.invalid:5432/nexus')).toBe(
        'postgresql://***:***@db.example.invalid:5432/nexus'
      );
      expect(maskPostgresUri('postgres://pguser:pgpass@localhost:5432/nexus_relational')).toBe(
        'postgres://***:***@localhost:5432/nexus_relational'
      );
    });

    it('should leave URIs without credentials unchanged', () => {
      const uri = 'postgresql://localhost:5432/nexus_relational';
      expect(maskPostgresUri(uri)).toBe(uri);
    });
  });

  describe('shouldUsePostgresSsl', () => {
    it('should detect cloud SSL hosts and sslmode=require', () => {
      expect(shouldUsePostgresSsl('postgresql://localhost:5432/nexus')).toBe(false);
      expect(shouldUsePostgresSsl('postgresql://host:5432/nexus?sslmode=require')).toBe(true);
      expect(shouldUsePostgresSsl('postgresql://db.example.supabase.co:5432/postgres')).toBe(true);
      expect(shouldUsePostgresSsl('postgresql://ep-demo.neon.tech/nexus')).toBe(true);
    });

    it('should respect explicit ssl override', () => {
      expect(shouldUsePostgresSsl('postgresql://localhost:5432/nexus', true)).toBe(true);
      expect(shouldUsePostgresSsl('postgresql://db.example.supabase.co:5432/postgres', false)).toBe(
        false
      );
    });
  });

  describe('buildPostgresPoolConfig', () => {
    it('should apply maxConnections=20 and timeout defaults', () => {
      const poolConfig = buildPostgresPoolConfig({
        connectionString: 'postgresql://user:pass@localhost:5432/nexus_relational',
      });

      expect(poolConfig).toMatchObject({
        max: DEFAULT_PG_MAX_CONNECTIONS,
        min: DEFAULT_PG_MIN_CONNECTIONS,
        idleTimeoutMillis: DEFAULT_PG_IDLE_TIMEOUT_MS,
        connectionTimeoutMillis: DEFAULT_PG_CONNECT_TIMEOUT_MS,
      });
      expect(poolConfig.max).toBe(20);
      expect(poolConfig.ssl).toBeUndefined();
    });

    it('should configure ssl when sslmode=require is present', () => {
      const poolConfig = buildPostgresPoolConfig({
        connectionString: 'postgresql://user:pass@db.example.invalid:5432/nexus?sslmode=require',
      });

      expect(poolConfig.ssl).toEqual({ rejectUnauthorized: false });
    });

    it('should reject empty, non-postgres, or invalid pool configs', () => {
      expect(() => buildPostgresPoolConfig({ connectionString: '   ' })).toThrow('non-empty');
      expect(() =>
        buildPostgresPoolConfig({ connectionString: 'mysql://localhost:3306/nexus' })
      ).toThrow('postgres://');
      expect(() =>
        buildPostgresPoolConfig({
          connectionString: 'postgresql://localhost:5432/nexus',
          minConnections: 25,
          maxConnections: 20,
        })
      ).toThrow('Invalid PostgreSQL pool configuration');
    });
  });

  describe('getPostgresConfigFromEnv', () => {
    it('should throw when DATABASE_URL or TEMPORAL_DATABASE_URL is missing', () => {
      expect(() => getPostgresConfigFromEnv({}, 'relational')).toThrow('DATABASE_URL');
      expect(() => getPostgresConfigFromEnv({}, 'temporal')).toThrow('TEMPORAL_DATABASE_URL');
    });

    it('should parse PG_MAX_CONNECTIONS and PG_SSL overrides', () => {
      const config = getPostgresConfigFromEnv({
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/nexus_relational',
        PG_MAX_CONNECTIONS: '15',
        PG_SSL: 'true',
      });

      expect(config.maxConnections).toBe(15);
      expect(config.ssl).toBe(true);
    });

    it('should reject non-numeric PG_MAX_CONNECTIONS', () => {
      expect(() =>
        getPostgresConfigFromEnv({
          DATABASE_URL: 'postgresql://localhost:5432/nexus_relational',
          PG_MAX_CONNECTIONS: 'abc',
        })
      ).toThrow('Invalid PG_MAX_CONNECTIONS');
    });
  });

  describe('pool lifecycle helpers', () => {
    it('should verify connectivity via pingPostgres', async () => {
      const fakePool = {
        query: vi.fn().mockResolvedValue({ rows: [{ ok: 1 }] }),
      } as unknown as Pool;

      expect(await pingPostgres(fakePool)).toBe(true);
    });

    it('should return false from enablePgVector if extension creation is unsupported', async () => {
      const fakePool = {
        query: vi.fn().mockRejectedValue(new Error('permission denied')),
      } as unknown as Pool;

      expect(await enablePgVector(fakePool)).toBe(false);
    });

    it('should skip disconnectPostgres when pool is already ended', async () => {
      const end = vi.fn();
      const fakePool = { ended: true, end } as unknown as Pool;

      await disconnectPostgres(fakePool);
      expect(end).not.toHaveBeenCalled();
    });

    it('should close pool once on SIGTERM and clean up listeners', async () => {
      const end = vi.fn().mockResolvedValue(undefined);
      const fakePool = { ended: false, end } as unknown as Pool;
      const silentLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

      const cleanup = registerPostgresShutdownHandlers(fakePool, {
        signals: ['SIGTERM'],
        logger: silentLogger,
        exitProcess: false,
      });

      process.emit('SIGTERM', 'SIGTERM');
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(end).toHaveBeenCalledTimes(1);

      cleanup();
    });
  });

  describe('relationalSchema', () => {
    it('should define all Phase 4, Phase 10, Phase 11, Phase 12, Phase 13, and Phase 15 relational tables', () => {
      expect(Object.keys(relationalSchema)).toEqual([
        'organizations',
        'users',
        'roles',
        'agentVersions',
        'workflowVersions',
        'refreshTokens',
        'organizationMembers',
        'organizationInvites',
        'permissions',
        'rolePermissions',
        'userRoles',
        'auditLogs',
        'agents',
        'agentToolPermissions',
        'agentCredentials',
        'tools',
        'workflows',
        'incidents',
        'approvalRequests',
        'organizationPolicies',
        'executions',
        'executionSteps',
        'deadLetterQueue',
        'costModels',
        'costRecords',
        'budgetLimits',
        'evaluationCases',
        'evaluationRuns',
        'onlineEvaluations',
        'onlineDriftConfigs',
        'agentReleases',
        'canaryDeployments',
        'chaosExperiments',
      ]);
    });
  });
});
