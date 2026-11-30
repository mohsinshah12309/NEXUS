/**
 * @nexus/api - Health Service
 * Phase 2: Strict TypeScript Configuration
 * Demonstrates explicit return types, no `any`, proper error handling.
 */

import { Injectable, Logger } from '@nestjs/common';

import type { HealthResponseDTO } from '@nexus/contracts';
import type { HealthStatus } from '@nexus/shared';

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  getHealth(): HealthResponseDTO {
    const checks: HealthStatus['checks'] = {
      database: this.checkDatabase(),
      temporal: this.checkTemporal(),
      llm: this.checkLLM(),
    };

    const allHealthy = Object.values(checks).every((check) => check === true);

    return {
      status: allHealthy ? 'ok' : 'degraded',
      service: 'nexus-api',
      timestamp: new Date().toISOString(),
      checks,
    };
  }

  private checkDatabase(): boolean {
    try {
      // Database connection check would go here
      this.logger.debug('Database check passed');
      return true;
    } catch (error) {
      this.logger.error(
        'Database check failed',
        error instanceof Error ? error.stack : String(error)
      );
      return false;
    }
  }

  private checkTemporal(): boolean {
    try {
      // Temporal connection check would go here
      this.logger.debug('Temporal check passed');
      return true;
    } catch (error) {
      this.logger.error(
        'Temporal check failed',
        error instanceof Error ? error.stack : String(error)
      );
      return false;
    }
  }

  private checkLLM(): boolean {
    try {
      // LLM provider check would go here
      this.logger.debug('LLM check passed');
      return true;
    } catch (error) {
      this.logger.error('LLM check failed', error instanceof Error ? error.stack : String(error));
      return false;
    }
  }
}
