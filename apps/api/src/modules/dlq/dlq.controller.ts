/**
 * @nexus/api - Dead Letter Queue REST Controller
 * Phase 35: DLQ Listing, Retry/Abort/Escalate Actions, Metrics & CSV Post-Mortem Export
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  type DeadLetterQueueItemResponseDTO,
  DlqActionRequest,
  type DlqActionRequestDTO,
  type DlqMetricsResponseDTO,
  EnqueueDlqRequest,
  type EnqueueDlqRequestDTO,
  ListDlqQuery,
  type ListDlqQueryDTO,
} from '@nexus/contracts';
import type { AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { DlqService } from './dlq.service';

interface RequestWithIp {
  readonly ip?: string | undefined;
}

interface HeaderWritableResponse {
  setHeader(name: string, value: string): void;
}

@ApiTags('dlq')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('dlq')
export class DlqController {
  constructor(private readonly dlqService: DlqService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:write')
  @ApiOperation({ summary: 'Route a permanently failed execution into the Dead Letter Queue' })
  async enqueue(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(EnqueueDlqRequest)) body: EnqueueDlqRequestDTO,
    @Req() request: RequestWithIp
  ): Promise<DeadLetterQueueItemResponseDTO> {
    return this.dlqService.enqueueFailedExecution({
      organizationId: user.organizationId,
      actorUserId: user.userId,
      actorEmail: user.email,
      dto: body,
      ipAddress: request.ip,
    });
  }

  @Get()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({ summary: 'List failed executions in the organization Dead Letter Queue' })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(ListDlqQuery)) query: ListDlqQueryDTO
  ): Promise<{
    readonly organizationId: string;
    readonly items: readonly DeadLetterQueueItemResponseDTO[];
  }> {
    const items = await this.dlqService.listEntries(user.organizationId, query);
    return {
      organizationId: user.organizationId,
      items,
    };
  }

  @Get('metrics')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary: 'Get DLQ failure breakdowns by agent, tool, and error type plus alerts',
  })
  async metrics(@CurrentUser() user: AuthenticatedUser): Promise<DlqMetricsResponseDTO> {
    return this.dlqService.getMetrics(user.organizationId);
  }

  @Get('export')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({ summary: 'Export Dead Letter Queue entries as CSV for post-mortem analysis' })
  async exportCsv(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(ListDlqQuery)) query: ListDlqQueryDTO,
    @Res({ passthrough: true }) res: HeaderWritableResponse
  ): Promise<string> {
    const csv = await this.dlqService.exportCsv(user.organizationId, query);
    res.setHeader('Content-Type', csv.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${csv.filename}"`);
    return csv.body;
  }

  @Post(':id/retry')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:write')
  @ApiOperation({ summary: 'Retry a failed execution entry from the Dead Letter Queue' })
  async retry(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(DlqActionRequest)) body: DlqActionRequestDTO,
    @Req() request: RequestWithIp
  ): Promise<DeadLetterQueueItemResponseDTO> {
    return this.dlqService.retryEntry({
      user,
      id,
      dto: body,
      ipAddress: request.ip,
    });
  }

  @Post(':id/abort')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:write')
  @ApiOperation({ summary: 'Abort a Dead Letter Queue entry permanently' })
  async abort(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(DlqActionRequest)) body: DlqActionRequestDTO,
    @Req() request: RequestWithIp
  ): Promise<DeadLetterQueueItemResponseDTO> {
    return this.dlqService.abortEntry({
      user,
      id,
      dto: body,
      ipAddress: request.ip,
    });
  }

  @Post(':id/escalate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:write')
  @ApiOperation({ summary: 'Escalate a Dead Letter Queue entry to an organization admin' })
  async escalate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(DlqActionRequest)) body: DlqActionRequestDTO,
    @Req() request: RequestWithIp
  ): Promise<DeadLetterQueueItemResponseDTO> {
    return this.dlqService.escalateEntry({
      user,
      id,
      dto: body,
      ipAddress: request.ip,
    });
  }
}
