import { Controller, Get, Header, UseGuards } from '@nestjs/common';

import { PostgresSloStore, type SloReport, type AuthenticatedUser } from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { SharedRateLimitGuard } from './shared-rate-limit.guard';
@Controller('executions/reliability/slo')
@UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
export class SloController {
  constructor(private readonly database: DatabaseService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermission('executions:read')
  async read(@CurrentUser() actor: AuthenticatedUser): Promise<SloReport> {
    return new PostgresSloStore(this.database.getClient().pool).read(actor.organizationId);
  }
}
