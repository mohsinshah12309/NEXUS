/**
 * @nexus/api - Shared PostgreSQL Database Service
 * Phase 10: Lazy pooled Drizzle/PostgreSQL client lifecycle for API modules
 */

import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';

import {
  type NexusPgDatabase,
  type PostgresClientHandle,
  createPostgresClient,
  disconnectPostgres,
  getPostgresConfigFromEnv,
} from '@nexus/shared';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private client: PostgresClientHandle | undefined;

  getClient(): PostgresClientHandle {
    if (this.client === undefined || this.client.pool.ended) {
      const config = getPostgresConfigFromEnv(process.env, 'relational');
      this.client = createPostgresClient({
        ...config,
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
