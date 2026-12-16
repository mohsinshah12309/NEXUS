import {
  Injectable,
  Logger,
  type NestInterceptor,
  type ExecutionContext,
  type CallHandler,
} from '@nestjs/common';
import type { Observable } from 'rxjs';

import { PostgresSloStore } from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';

import { reports } from './report-cache';
@Injectable()
export class SloInterceptor implements NestInterceptor {
  private store: PostgresSloStore | undefined;
  private readonly logger = new Logger('SLO');
  private lastWarning = 0;
  constructor(private readonly database: DatabaseService) {}
  private async record(org: string, status: number, duration: number): Promise<void> {
    this.store ??= new PostgresSloStore(this.database.getClient().pool);
    await this.store.recordHttp(org, status, duration);
    reports.invalidate(org);
  }
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp(),
      request = http.getRequest<{
        user?: { organizationId: string };
        agentIdentity?: { organizationId: string };
      }>(),
      response = http.getResponse<{
        statusCode: number;
        once?: (event: string, callback: () => void) => void;
      }>();
    const org = request.user?.organizationId ?? request.agentIdentity?.organizationId,
      started = performance.now();
    if (org !== undefined)
      response.once?.('finish', () => {
        void this.record(org, response.statusCode, performance.now() - started).catch(() => {
          if (Date.now() - this.lastWarning > 60000) {
            this.lastWarning = Date.now();
            this.logger.warn('SLO observation could not be persisted');
          }
        });
      });
    return next.handle();
  }
}
