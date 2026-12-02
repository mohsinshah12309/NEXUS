/**
 * @nexus/api - Executions RBAC Controller
 * Phase 12: Enforces executions:read and executions:approve permissions
 */

import crypto from 'node:crypto';

import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import { ApproveExecutionRequest, type ApproveExecutionRequestDTO } from '@nexus/contracts';
import type { AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

@ApiTags('executions')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('executions')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ExecutionsController {
  @Get()
  @RequirePermission('executions:read')
  @ApiOperation({ summary: 'List executions scoped to the active organization' })
  listExecutions(@CurrentUser() user: AuthenticatedUser): {
    readonly organizationId: string;
    readonly items: readonly unknown[];
  } {
    return {
      organizationId: user.organizationId,
      items: [],
    };
  }

  @Post('approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('executions:approve')
  @ApiOperation({ summary: 'Approve or reject a pending execution approval request' })
  approveExecution(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(ApproveExecutionRequest)) body: ApproveExecutionRequestDTO
  ): {
    readonly executionId: string;
    readonly organizationId: string;
    readonly status: 'approved' | 'rejected';
    readonly decidedBy: string;
    readonly decidedAt: string;
    readonly comment?: string | undefined;
  } {
    return {
      executionId: body.executionId ?? crypto.randomUUID(),
      organizationId: user.organizationId,
      status: body.decision === 'reject' ? 'rejected' : 'approved',
      decidedBy: user.userId,
      decidedAt: new Date().toISOString(),
      ...(body.comment !== undefined ? { comment: body.comment } : {}),
    };
  }
}
