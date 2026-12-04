/**
 * @nexus/api - Workflows Controller
 * Phase 16 & Phase 17: Workflow definition CRUD, immutable versions, promotion, rollback, and diffing
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  CreateWorkflowRequest,
  type CreateWorkflowRequestDTO,
  DiffWorkflowVersionsQuery,
  type DiffWorkflowVersionsQueryDTO,
  ListWorkflowsQuery,
  type ListWorkflowsQueryDTO,
  RollbackWorkflowRequest,
  type RollbackWorkflowRequestDTO,
  UpdateWorkflowRequest,
  type UpdateWorkflowRequestDTO,
  type WorkflowResponseDTO,
  type WorkflowVersionDiffResponseDTO,
  type WorkflowVersionResponseDTO,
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

  @Get(':id/versions/diff')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('workflows:read')
  @ApiOperation({ summary: 'Compare two immutable workflow versions and return structural diff' })
  async diffWorkflowVersions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(DiffWorkflowVersionsQuery)) query: DiffWorkflowVersionsQueryDTO
  ): Promise<WorkflowVersionDiffResponseDTO> {
    return this.workflowsService.diffWorkflowVersions(user.organizationId, id, query);
  }

  @Get(':id/versions/:versionId')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('workflows:read')
  @ApiOperation({ summary: 'Get an immutable workflow version snapshot by ID or version number' })
  async getWorkflowVersion(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('versionId') versionId: string
  ): Promise<WorkflowVersionResponseDTO> {
    return this.workflowsService.getWorkflowVersion(user.organizationId, id, versionId);
  }

  @Get(':id/versions')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('workflows:read')
  @ApiOperation({ summary: 'List all immutable versions for a workflow' })
  async listWorkflowVersions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string
  ): Promise<readonly WorkflowVersionResponseDTO[]> {
    return this.workflowsService.listWorkflowVersions(user.organizationId, id);
  }

  @Post(':id/versions/:versionId/promote')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('workflows:write')
  @ApiOperation({
    summary: 'Promote an immutable workflow version to active, creating a new active snapshot',
  })
  async promoteWorkflowVersion(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('versionId') versionId: string
  ): Promise<WorkflowResponseDTO> {
    return this.workflowsService.promoteWorkflowVersion(user, id, versionId);
  }

  @Post(':id/rollback')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('workflows:write')
  @ApiOperation({
    summary:
      'Roll back a workflow to a previous immutable version snapshot without mutating history',
  })
  async rollbackWorkflow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(RollbackWorkflowRequest)) body: RollbackWorkflowRequestDTO
  ): Promise<WorkflowResponseDTO> {
    return this.workflowsService.rollbackWorkflow(user, id, body);
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('workflows:write')
  @ApiOperation({
    summary:
      'Edit a workflow definition (creates a new immutable version without mutating prior ones)',
  })
  async updateWorkflow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateWorkflowRequest)) body: UpdateWorkflowRequestDTO
  ): Promise<WorkflowResponseDTO> {
    return this.workflowsService.updateWorkflow(user, id, body);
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
