import { Controller, BadRequestException, Query, Get, Header, UseGuards } from '@nestjs/common';
import { ApiQuery, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { z } from 'zod';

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
export const alertPage = z
  .array(
    z
      .object({
        id: z.string().uuid(),
        organizationId: z.string().uuid(),
        kind: z.enum(['availability', 'latency', 'recovery']),
        status: z.enum(['pending', 'retry', 'failed', 'inbox', 'delivered']),
        attempts: z.number().int().min(0).max(5),
        createdAt: z.string().datetime(),
      })
      .strict()
  )
  .max(100);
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
  @ApiBearerAuth()
  @ApiQuery({
    name: 'before',
    required: false,
    description: 'Last alert ID from previous page',
    schema: { type: 'string', format: 'uuid' },
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 100 },
  })
  @ApiResponse({ status: 400, description: 'Invalid pagination' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Missing executions:read' })
  @ApiResponse({ status: 429, description: 'Request limit exceeded' })
  @ApiResponse({ status: 503, description: 'Capacity unavailable' })
  @ApiResponse({
    status: 200,
    schema: {
      type: 'array',
      maxItems: 100,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'organizationId', 'kind', 'status', 'attempts', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          organizationId: { type: 'string', format: 'uuid' },
          kind: { type: 'string', enum: ['availability', 'latency', 'recovery'] },
          status: { type: 'string', enum: ['pending', 'retry', 'failed', 'inbox', 'delivered'] },
          attempts: { type: 'integer', minimum: 0, maximum: 5 },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
    },
  })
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
    const page = await new PostgresAlertStore(this.database.getClient().pool).list(
      actor.organizationId,
      before,
      Number(limit)
    );
    return alertPage
      .max(Number(limit))
      .refine((rows) => rows.every((row) => row.organizationId === actor.organizationId))
      .parse(page);
  }
}
