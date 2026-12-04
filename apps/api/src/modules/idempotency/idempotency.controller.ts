/**
 * @nexus/api - Idempotency Metrics & Cleanup Controller
 * Phase 30: Deduplication Monitoring Dashboard & Manual Expired-Key Cleanup
 */

import { Controller, Get, HttpCode, HttpStatus, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import type {
  IdempotencyCleanupResponseDTO,
  IdempotencyMetricsResponseDTO,
} from '@nexus/contracts';
import type { AuthenticatedUser } from '@nexus/shared';

import { AuditService } from '../audit/audit.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { IdempotencyService } from './idempotency.service';

interface RequestWithIp {
  readonly ip?: string | undefined;
}

@ApiTags('idempotency')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('idempotency')
export class IdempotencyController {
  constructor(
    private readonly idempotencyService: IdempotencyService,
    private readonly auditService: AuditService
  ) {}

  @Get('metrics')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary: 'Retrieve idempotency store metrics and recent duplicate request dashboard',
  })
  async getMetrics(
    @CurrentUser() user: AuthenticatedUser,
    @Query('limit') limitRaw?: string
  ): Promise<IdempotencyMetricsResponseDTO> {
    const parsedLimit = limitRaw !== undefined ? Number(limitRaw) : 20;
    const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(100, parsedLimit) : 20;

    const [metrics, recentDuplicates] = await Promise.all([
      this.idempotencyService.getMetrics(),
      this.idempotencyService.listRecentDuplicates(user.organizationId, limit),
    ]);

    const totalLookups = metrics.hits + metrics.misses;
    const deduplicationRate =
      totalLookups > 0 ? Number((metrics.hits / totalLookups).toFixed(4)) : 0;

    return {
      metrics,
      recentDuplicates: [...recentDuplicates],
      deduplicationRate,
    };
  }

  @Post('cleanup')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('settings:write')
  @ApiOperation({ summary: 'Clean up expired idempotency records immediately (admin only)' })
  async cleanupExpired(
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: RequestWithIp
  ): Promise<IdempotencyCleanupResponseDTO> {
    const removedCount = await this.idempotencyService.cleanupExpired(new Date());
    const metrics = await this.idempotencyService.getMetrics();
    const cleanedAt = new Date().toISOString();

    await this.auditService.recordSecurityEvent({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      actorEmail: user.email,
      action: 'IDEMPOTENCY_EXPIRED_CLEANUP',
      resource: 'idempotency_keys',
      requiredPermission: 'settings:write',
      outcome: 'allowed',
      reason: `Manual idempotency cleanup removed ${removedCount} expired entries (${metrics.backend})`,
      ipAddress: request.ip ?? null,
    });

    return {
      removedCount,
      cleanedAt,
      backend: metrics.backend,
    };
  }
}
