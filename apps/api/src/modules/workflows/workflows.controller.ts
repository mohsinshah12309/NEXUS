/**
 * @nexus/api - Workflows Controller
 * Phase 16: Workflow definition creation, listing, detail inspection, and React Flow visualization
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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  CreateWorkflowRequest,
  type CreateWorkflowRequestDTO,
  ListWorkflowsQuery,
  type ListWorkflowsQueryDTO,
  type WorkflowResponseDTO,
} from '@nexus/contracts';
import type { AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { WorkflowsService } from './workflows.service';

@ApiTags('workflows')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('workflows')
export class WorkflowsController {
  constructor(private readonly workflowsService: WorkflowsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('workflows:write')
  @ApiOperation({
    summary: 'Create a workflow definition after DAG cycle detection and agent/tool validation',
  })
  async createWorkflow(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateWorkflowRequest)) body: CreateWorkflowRequestDTO
  ): Promise<WorkflowResponseDTO> {
    return this.workflowsService.createWorkflow(user, body);
  }

  @Get()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('workflows:read')
  @ApiOperation({ summary: 'List workflow definitions scoped to the active organization' })
  async listWorkflows(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(ListWorkflowsQuery)) query: ListWorkflowsQueryDTO
  ): Promise<readonly WorkflowResponseDTO[]> {
    return this.workflowsService.listWorkflows(user.organizationId, query);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('workflows:read')
  @ApiOperation({
    summary: 'Get workflow definition with steps and React Flow visualization nodes and edges',
  })
  async getWorkflow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string
  ): Promise<WorkflowResponseDTO> {
    return this.workflowsService.getWorkflow(user.organizationId, id);
  }
}
