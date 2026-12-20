/**
 * @nexus/api - Shared PostgreSQL Database Service
 * Phase 10: Lazy pooled Drizzle/PostgreSQL client lifecycle for API modules
 */

import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';

import {
  type NexusPgDatabase,
  type PostgresClientHandle,
  createPostgresClient,
  disconnectPostgres,
  getPostgresConfigFromEnv,
} from '@nexus/shared';

@Injectable()
export class DatabaseService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private client: PostgresClientHandle | undefined;

  getClient(): PostgresClientHandle {
    if (this.client === undefined || this.client.pool.ended) {
      const config = getPostgresConfigFromEnv(process.env, 'relational');
      this.client = createPostgresClient({
        ...config,
        // The session write and the three permission reads share this pool.
        minConnections:
          process.env['NODE_ENV'] === 'production'
            ? Math.min(4, config.maxConnections ?? 4)
            : config.minConnections,
        logger: {
          info: (message, meta): void => {
            this.logger.log(JSON.stringify({ message, ...meta }));
          },
          warn: (message, meta): void => {
            this.logger.warn(JSON.stringify({ message, ...meta }));
          },
          error: (message, meta): void => {
            this.logger.error(JSON.stringify({ message, ...meta }));
          },
        },
      });
    }

    return this.client;
  }

  async onApplicationBootstrap(): Promise<void> {
    if (
      process.env['NODE_ENV'] !== 'production' ||
      (process.env['DATABASE_URL']?.trim() ?? '') === ''
    )
      return;
    // pg's minimum only retains existing connections. Establish them once before
    // the service accepts traffic. No polling or background keepalive job.
    const pool = this.getClient().pool;
    const count = Math.min(4, pool.options.max ?? 4);
    const results = await Promise.allSettled(
      Array.from({ length: count }, () => pool.query('SELECT 1'))
    );
    if (results.some((r) => r.status === 'rejected'))
      this.logger.warn('Some database connections will be opened on demand.');
  }
  getDb(): NexusPgDatabase {
    return this.getClient().db;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client !== undefined) {
      await disconnectPostgres(this.client.pool).catch(() => undefined);
      this.client = undefined;
    }
  }
}
