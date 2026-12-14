import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';

import type { AuthenticatedUser } from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { TemporalService } from '../temporal/temporal.service';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { A2ATaskService, a2aAgentCard } from './a2a-task.service';
import { SharedRateLimitGuard } from './shared-rate-limit.guard';
@Controller('a2a')
@UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
export class A2AController {
  private tasks: A2ATaskService | undefined;
  constructor(
    private readonly database: DatabaseService,
    private readonly temporal: TemporalService
  ) {}
  @Get('agent-card')
  @RequirePermission('executions:read')
  @Header('Cache-Control', 'no-store')
  card(): Record<string, unknown> {
    const endpoint = process.env['A2A_PUBLIC_ENDPOINT'];
    if (endpoint === undefined)
      throw new ServiceUnavailableException('A2A_PUBLIC_ENDPOINT is not configured');
    return a2aAgentCard(endpoint);
  }
  @Post()
  @HttpCode(200)
  @RequirePermission('executions:write')
  @Header('Cache-Control', 'no-store')
  async rpc(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: unknown
  ): Promise<Record<string, unknown>> {
    this.tasks ??= new A2ATaskService(this.database.getClient().pool, this.temporal);
    return this.tasks.dispatch(actor.organizationId, body);
  }
}
