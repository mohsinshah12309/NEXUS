/**
 * @nexus/api - Human Approval Workflow REST Controller
 * Phase 25 & Phase 26: Full Approval Lifecycle, Escalation, Bulk Low-Risk, Templates & Analytics
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  type ApprovalAnalyticsResponseDTO,
  type ApprovalRequestResponseDTO,
  type ApprovalTemplateResponseDTO,
  BulkApprovalDecisionRequest,
  type BulkApprovalDecisionRequestDTO,
  type BulkApprovalDecisionResponseDTO,
  CreateApprovalRequest,
  type CreateApprovalRequestDTO,
  DecideApprovalRequest,
  type DecideApprovalRequestDTO,
  RevokeApprovalRequest,
  type RevokeApprovalRequestDTO,
} from '@nexus/contracts';
import type { AgentIdentityContext, AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentAgent } from '../agents/decorators/current-agent.decorator';
import { ActorAuthGuard } from '../agents/guards/actor-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { IdempotentRoute, IdempotencyInterceptor } from '../idempotency/idempotency.interceptor';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { ApprovalsService } from './approvals.service';

interface RequestWithIp {
  readonly ip?: string | undefined;
}

@ApiTags('approvals')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvalsService: ApprovalsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(ActorAuthGuard, PermissionsGuard)
  @RequirePermission('executions:write')
  @UseInterceptors(IdempotencyInterceptor)
  @IdempotentRoute({ required: false })
  @ApiOperation({ summary: 'Create a human approval request with 1-hour expiry and context' })
  async createApproval(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @CurrentAgent() agent: AgentIdentityContext | undefined,
    @Body(new ZodValidationPipe(CreateApprovalRequest)) body: CreateApprovalRequestDTO
  ): Promise<ApprovalRequestResponseDTO> {
    const organizationId = agent?.organizationId ?? user?.organizationId ?? '';
    return this.approvalsService.createApproval({
      organizationId,
      dto: body,
    });
  }

  @Get('pending')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({ summary: 'List pending approval requests scoped to the active organization' })
  async listPendingApprovals(@CurrentUser() user: AuthenticatedUser): Promise<{
    readonly organizationId: string;
    readonly items: readonly ApprovalRequestResponseDTO[];
  }> {
    const items = await this.approvalsService.listPendingApprovals(user.organizationId);
    return {
      organizationId: user.organizationId,
      items,
    };
  }

  @Get('templates')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({ summary: 'List pre-configured approval templates for common actions' })
  getTemplates(): {
    readonly items: readonly ApprovalTemplateResponseDTO[];
  } {
    return { items: this.approvalsService.getApprovalTemplates() };
  }

  @Get('analytics')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary: 'Compute approval rate, average decision latency, and approver workload',
  })
  async getAnalytics(
    @CurrentUser() user: AuthenticatedUser
  ): Promise<ApprovalAnalyticsResponseDTO> {
    return this.approvalsService.getApprovalAnalytics(user.organizationId);
  }

  @Post('escalate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:write')
  @ApiOperation({
    summary: 'Escalate pending approvals older than 30 minutes to organization admins',
  })
  async escalateOverdue(@CurrentUser() user: AuthenticatedUser): Promise<{
    readonly escalatedCount: number;
    readonly items: readonly ApprovalRequestResponseDTO[];
  }> {
    const items = await this.approvalsService.escalateOverdueApprovals(user.organizationId);
    return { escalatedCount: items.length, items };
  }

  @Post('bulk-decision')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:approve')
  @ApiOperation({ summary: 'Bulk approve or reject multiple low-risk pending approvals' })
  async bulkDecision(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(BulkApprovalDecisionRequest)) body: BulkApprovalDecisionRequestDTO,
    @Req() request: RequestWithIp
  ): Promise<BulkApprovalDecisionResponseDTO> {
    return this.approvalsService.bulkDecideApprovals({
      user,
      dto: body,
      ipAddress: request.ip,
    });
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary: 'Get full approval request details with context and immutable decision history',
  })
  async getApprovalDetails(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') approvalId: string
  ): Promise<ApprovalRequestResponseDTO> {
    return this.approvalsService.getApprovalDetails(user.organizationId, approvalId);
  }

  @Post(':id/decision')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:approve')
  @ApiOperation({ summary: 'Approve or reject a pending approval request' })
  async decideApproval(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') approvalId: string,
    @Body(new ZodValidationPipe(DecideApprovalRequest)) body: DecideApprovalRequestDTO,
    @Req() request: RequestWithIp
  ): Promise<ApprovalRequestResponseDTO> {
    return this.approvalsService.decideApproval({
      user,
      approvalId,
      dto: body,
      ipAddress: request.ip,
    });
  }

  @Post(':id/revoke')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:write')
  @ApiOperation({ summary: 'Revoke a pending approval request before execution' })
  async revokeApproval(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') approvalId: string,
    @Body(new ZodValidationPipe(RevokeApprovalRequest)) body: RevokeApprovalRequestDTO,
    @Req() request: RequestWithIp
  ): Promise<ApprovalRequestResponseDTO> {
    return this.approvalsService.revokeApproval({
      user,
      approvalId,
      reason: body.reason,
      ipAddress: request.ip,
    });
  }
}
