import { Controller, Get, Post, Param, UseGuards, Header, NotFoundException } from '@nestjs/common';
import { z } from 'zod';

import {
  PostgresEventStore,
  PostgresEventProjection,
  type EventProjectionView,
  type AuthenticatedUser,
} from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { DatabaseService } from '../../database/database.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { SharedRateLimitGuard } from './shared-rate-limit.guard';
@Controller('executions/:executionId/event-state')
@UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
export class EventStateController {
  private projection: PostgresEventProjection | undefined;
  constructor(private readonly database: DatabaseService) {}
  private store(): PostgresEventProjection {
    this.projection ??= new PostgresEventProjection(
      new PostgresEventStore(this.database.getClient().pool)
    );
    return this.projection;
  }
  @Get()
  @RequirePermission('executions:read')
  @Header('Cache-Control', 'no-store')
  async read(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('executionId', new ZodValidationPipe(z.string().uuid())) id: string
  ): Promise<EventProjectionView> {
    const view = await this.store().read(actor.organizationId, id);
    if (view.sourceVersion === 0) throw new NotFoundException('Execution event stream not found');
    return view;
  }
  @Post('rebuild')
  @RequirePermission('executions:write')
  @Header('Cache-Control', 'no-store')
  async rebuild(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('executionId', new ZodValidationPipe(z.string().uuid())) id: string
  ): Promise<EventProjectionView> {
    const view = await this.store().rebuild(actor.organizationId, id);
    if (view.sourceVersion === 0) throw new NotFoundException('Execution event stream not found');
    return view;
  }
}
