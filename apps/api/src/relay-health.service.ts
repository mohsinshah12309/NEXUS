import { Inject, Injectable } from '@nestjs/common';

import type { DependencyHealth } from '@nexus/shared';

import { DatabaseService } from './database/database.service';
import { HealthService } from './health.service';
@Injectable()
export class RelayHealthService extends HealthService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {
    super();
  }
  private pending: Promise<DependencyHealth> | undefined;
  override async checkMongo(
    env: Readonly<Record<string, string | undefined>> = process.env
  ): Promise<DependencyHealth> {
    if (this.pending !== undefined) return this.pending;
    const start = Date.now();
    this.pending = (async (): Promise<DependencyHealth> => {
      const first = await super.checkMongo(env);
      if (first.status !== 'down') return first;
      const second = await super.checkMongo(env);
      return { ...second, latencyMs: Date.now() - start };
    })();
    try {
      return await this.pending;
    } finally {
      this.pending = undefined;
    }
  }
  override async checkTemporal(
    env: Readonly<Record<string, string | undefined>> = process.env
  ): Promise<DependencyHealth> {
    if (env['TEMPORAL_ADDRESS'] !== 'temporal-disabled.invalid:7233')
      return super.checkTemporal(env);
    const start = Date.now();
    try {
      const result = await this.database
        .getClient()
        .pool.query(
          "SELECT 1 FROM nexus_private.dashboard_worker WHERE singleton AND seen_at>now()-interval '60 seconds'"
        );
      if (result.rowCount === 1)
        return {
          status: 'up',
          message: 'Dashboard relay only: local Temporal worker heartbeat',
          latencyMs: Date.now() - start,
        };
    } catch {
      /* missing migration or unavailable database */
    }
    return {
      status: 'down',
      message: 'No recent dashboard worker heartbeat',
      latencyMs: Date.now() - start,
    };
  }
}
