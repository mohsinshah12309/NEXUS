import { Controller, BadRequestException, Query, Get, Header, UseGuards } from '@nestjs/common';

import {
  errorBudget,
  type ErrorBudget,
  PostgresAlertStore,
  type ReliabilityAlert,
  PostgresSloStore,
  type SloReport,
  type AuthenticatedUser,
} from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { reports } from './report-cache';
import { SharedRateLimitGuard } from './shared-rate-limit.guard';
@Controller('executions/reliability/slo')
@UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
export class SloController {
  constructor(private readonly database: DatabaseService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermission('executions:read')
  async read(@CurrentUser() actor: AuthenticatedUser): Promise<SloReport> {
    return reports.read(actor.organizationId, () =>
      new PostgresSloStore(this.database.getClient().pool).read(actor.organizationId)
    );
  }
  @Get('error-budget')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('executions:read')
  async budget(
    @CurrentUser() actor: AuthenticatedUser
  ): Promise<{ availability: ErrorBudget; latency: ErrorBudget; recovery: ErrorBudget }> {
    const store = new PostgresSloStore(this.database.getClient().pool);
    const [month, hour, short] = await Promise.all([
      store.read(actor.organizationId, 43200),
      store.read(actor.organizationId, 60),
      store.read(actor.organizationId, 5),
    ]);
    return {
      availability: errorBudget(month.apiAvailability, hour.apiAvailability, short.apiAvailability),
      latency: errorBudget(month.apiLatency, hour.apiLatency, short.apiLatency),
      recovery: errorBudget(
        month.recoveryWithinFiveMinutes,
        hour.recoveryWithinFiveMinutes,
        short.recoveryWithinFiveMinutes
      ),
    };
  }
  @Get('alerts')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('executions:read')
  async alerts(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('before') before?: string,
    @Query('limit') limit = '100'
  ): Promise<ReliabilityAlert[]> {
    if (
      typeof limit !== 'string' ||
      !/^([1-9][0-9]?|100)$/.test(limit) ||
      (before !== undefined &&
        (typeof before !== 'string' ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(before)))
    )
      throw new BadRequestException('Invalid alert pagination');
    return new PostgresAlertStore(this.database.getClient().pool).list(
      actor.organizationId,
      before,
      Number(limit)
    );
  }
}
