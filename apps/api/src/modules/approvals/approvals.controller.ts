/**
 * @nexus/api - Human Approval Workflow REST Controller
 * Phase 25: POST /approvals, GET /approvals/pending, POST /approvals/:id/decision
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
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  type ApprovalRequestResponseDTO,
  CreateApprovalRequest,
  type CreateApprovalRequestDTO,
  DecideApprovalRequest,
  type DecideApprovalRequestDTO,
} from '@nexus/contracts';
import type { AgentIdentityContext, AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentAgent } from '../agents/decorators/current-agent.decorator';
import { ActorAuthGuard } from '../agents/guards/actor-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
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
}
