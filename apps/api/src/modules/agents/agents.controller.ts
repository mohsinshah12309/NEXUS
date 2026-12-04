/**
 * @nexus/api - Agents CRUD & Lifecycle Controller
 * Phase 12, Phase 13 & Phase 14: Full Agent CRUD, pagination/filtering, evaluation gates, promotion, and credentials
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  type AgentCredentialCreatedResponseDTO,
  type AgentCredentialResponseDTO,
  type AgentDetailsResponseDTO,
  type AgentReleaseResponseDTO,
  type AgentResponseDTO,
  AgentToolCheckRequest,
  type AgentToolCheckRequestDTO,
  type AgentToolCheckResponseDTO,
  type AgentToolPermissionResponseDTO,
  type AgentVersionDiffResponseDTO,
  type AgentVersionResponseDTO,
  CreateAgentCredentialRequest,
  type CreateAgentCredentialRequestDTO,
  CreateAgentRequest,
  type CreateAgentRequestDTO,
  DiffAgentVersionsQuery,
  type DiffAgentVersionsQueryDTO,
  EvaluateAgentRequest,
  type EvaluateAgentRequestDTO,
  ListAgentsQuery,
  type ListAgentsQueryDTO,
  type PaginatedAgentsResponseDTO,
  PromoteAgentRequest,
  type PromoteAgentRequestDTO,
  PromoteToProductionRequest,
  type PromoteToProductionRequestDTO,
  PromoteToStagingRequest,
  type PromoteToStagingRequestDTO,
  RollbackAgentRequest,
  type RollbackAgentRequestDTO,
  type RollbackAgentResponseDTO,
  UpdateAgentRequest,
  type UpdateAgentRequestDTO,
  UpdateAgentToolPermissionsRequest,
  type UpdateAgentToolPermissionsRequestDTO,
} from '@nexus/contracts';
import type {
  AgentIdentityContext,
  AgentReadinessScorecard,
  AuthenticatedUser,
} from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { AgentsService } from './agents.service';
import { CurrentAgent } from './decorators/current-agent.decorator';
import { ActorAuthGuard } from './guards/actor-auth.guard';

@ApiTags('agents')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('agents')
export class AgentsController {
  constructor(private readonly agentsService: AgentsService) {}

  @Get()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({ summary: 'List agents with pagination and filtering scoped to the organization' })
  async listAgents(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(ListAgentsQuery)) query: ListAgentsQueryDTO
  ): Promise<PaginatedAgentsResponseDTO> {
    return this.agentsService.listAgents(user.organizationId, query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({ summary: 'Create a draft agent within the active organization' })
  async createAgent(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateAgentRequest)) body: CreateAgentRequestDTO
  ): Promise<AgentResponseDTO> {
    return this.agentsService.createAgent(user, body);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({
    summary: 'Get agent details, explicit tool permissions, and readiness scorecard',
  })
  async getAgent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string
  ): Promise<AgentDetailsResponseDTO> {
    return this.agentsService.getAgent(user.organizationId, id);
  }

  @Get(':id/readiness')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({
    summary:
      'Compute weighted Production Readiness Scorecard (Tests 30%, Eval 25%, Security 20%, Ops 25%)',
  })
  async getAgentReadiness(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string
  ): Promise<AgentReadinessScorecard> {
    return this.agentsService.getReadinessScorecard(user.organizationId, id);
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({ summary: 'Update a draft agent (only draft status is editable freely)' })
  async updateAgent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateAgentRequest)) body: UpdateAgentRequestDTO
  ): Promise<AgentResponseDTO> {
    return this.agentsService.updateAgent(user, id, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:delete')
  @ApiOperation({ summary: 'Soft-delete an agent (sets deletedAt)' })
  async deleteAgent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string
  ): Promise<{
    readonly deleted: boolean;
    readonly id: string;
    readonly organizationId: string;
  }> {
    return this.agentsService.deleteAgent(user.organizationId, id);
  }

  @Post(':id/evaluations')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('evaluations:run')
  @ApiOperation({ summary: 'Run or record evaluation metrics and update readiness scorecard' })
  async evaluateAgent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(EvaluateAgentRequest)) body: EvaluateAgentRequestDTO
  ): Promise<AgentResponseDTO> {
    return this.agentsService.evaluateAgent(user, id, body);
  }

  @Post(':id/promote')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({
    summary:
      'Promote agent draft -> staging -> production (requires evaluation pass and production approval)',
  })
  async promoteAgent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(PromoteAgentRequest)) body: PromoteAgentRequestDTO
  ): Promise<AgentResponseDTO> {
    return this.agentsService.promoteAgent(user, id, body);
  }

  @Post(':id/promote-to-staging')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({
    summary: 'Promote agent draft -> staging (requires eval pass) and record release notes',
  })
  async promoteToStaging(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(PromoteToStagingRequest)) body: PromoteToStagingRequestDTO
  ): Promise<{ readonly agent: AgentResponseDTO; readonly release: AgentReleaseResponseDTO }> {
    return this.agentsService.promoteToStaging(user, id, body);
  }

  @Post(':id/promote-to-production')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({
    summary:
      'Promote agent staging -> production (requires scorecard pass + admin approval + optional 10% canary)',
  })
  async promoteToProduction(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(PromoteToProductionRequest)) body: PromoteToProductionRequestDTO
  ): Promise<{ readonly agent: AgentResponseDTO; readonly release: AgentReleaseResponseDTO }> {
    return this.agentsService.promoteToProduction(user, id, body);
  }

  @Get(':id/releases')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({
    summary: 'List agent release history with release notes diffs, canary config & audit metadata',
  })
  async listReleases(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string
  ): Promise<{
    readonly organizationId: string;
    readonly agentId: string;
    readonly items: readonly AgentReleaseResponseDTO[];
  }> {
    const items = await this.agentsService.listReleases(user.organizationId, id);
    return {
      organizationId: user.organizationId,
      agentId: id,
      items,
    };
  }

  @Get(':id/versions/diff')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({
    summary:
      'Compare prompt, model config, tools, and budget differences between two agent versions',
  })
  async diffVersions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(DiffAgentVersionsQuery)) query: DiffAgentVersionsQueryDTO
  ): Promise<AgentVersionDiffResponseDTO> {
    return this.agentsService.diffVersions({
      organizationId: user.organizationId,
      agentId: id,
      from: query.from,
      to: query.to,
    });
  }

  @Get(':id/versions')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({
    summary:
      'List immutable agent version snapshots with status, prompt, config & evaluation results',
  })
  async listVersions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string
  ): Promise<{
    readonly organizationId: string;
    readonly agentId: string;
    readonly items: readonly AgentVersionResponseDTO[];
  }> {
    const items = await this.agentsService.listVersions(user.organizationId, id);
    return {
      organizationId: user.organizationId,
      agentId: id,
      items,
    };
  }

  @Post(':id/rollback/:versionId')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({
    summary:
      'Revert agent configuration to a previous immutable version with fresh execution context & audit trail',
  })
  async rollbackVersion(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Body(new ZodValidationPipe(RollbackAgentRequest)) body: RollbackAgentRequestDTO
  ): Promise<RollbackAgentResponseDTO> {
    return this.agentsService.rollbackAgent(user, id, versionId, body);
  }

  @Put(':id/tool-permissions')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({ summary: 'Set explicit agent-specific tool permissions' })
  async setToolPermissions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateAgentToolPermissionsRequest))
    body: UpdateAgentToolPermissionsRequestDTO
  ): Promise<readonly AgentToolPermissionResponseDTO[]> {
    return this.agentsService.setToolPermissions(user, id, body.toolPermissions);
  }

  @Get(':id/tool-permissions')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({ summary: 'List explicit tool permissions assigned to an agent' })
  async listToolPermissions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string
  ): Promise<readonly AgentToolPermissionResponseDTO[]> {
    return this.agentsService.listToolPermissions(user.organizationId, id);
  }

  @Post(':id/credentials')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({ summary: 'Issue short-lived scoped credentials (1h default) for an agent' })
  async issueCredential(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateAgentCredentialRequest))
    body: CreateAgentCredentialRequestDTO
  ): Promise<AgentCredentialCreatedResponseDTO> {
    return this.agentsService.issueCredential(user, id, body);
  }

  @Get(':id/credentials')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({ summary: 'List issued credentials for an agent' })
  async listCredentials(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string
  ): Promise<readonly AgentCredentialResponseDTO[]> {
    return this.agentsService.listCredentials(user.organizationId, id);
  }

  @Delete(':id/credentials/:credentialId')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({ summary: 'Revoke an issued agent credential' })
  async revokeCredential(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('credentialId') credentialId: string
  ): Promise<AgentCredentialResponseDTO> {
    return this.agentsService.revokeCredential(user.organizationId, id, credentialId);
  }

  @Post(':id/tools/check')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ActorAuthGuard, PermissionsGuard)
  @ApiOperation({
    summary:
      'Evaluate tool access within OpenTelemetry agent span and block impersonation or unlisted tools',
  })
  async checkToolAccess(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @CurrentAgent() agent: AgentIdentityContext | undefined,
    @Body(new ZodValidationPipe(AgentToolCheckRequest)) body: AgentToolCheckRequestDTO
  ): Promise<AgentToolCheckResponseDTO> {
    const organizationId = agent?.organizationId ?? user?.organizationId ?? '';
    return this.agentsService.evaluateToolAccess({
      organizationId,
      agentId: id,
      toolName: body.toolName,
      actorAgentId: agent?.agentId,
      targetAgentId: body.targetAgentId,
      credentialId: agent?.credentialId,
    });
  }
}
