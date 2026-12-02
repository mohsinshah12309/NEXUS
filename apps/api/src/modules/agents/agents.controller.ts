/**
 * @nexus/api - Agents Controller
 * Phase 12 & Phase 13: Tenant-scoped agent lifecycle, tool permissions, credentials, and tool boundary checks
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  type AgentCredentialCreatedResponseDTO,
  type AgentCredentialResponseDTO,
  type AgentResponseDTO,
  AgentToolCheckRequest,
  type AgentToolCheckRequestDTO,
  type AgentToolCheckResponseDTO,
  type AgentToolPermissionResponseDTO,
  CreateAgentCredentialRequest,
  type CreateAgentCredentialRequestDTO,
  CreateAgentRequest,
  type CreateAgentRequestDTO,
  UpdateAgentToolPermissionsRequest,
  type UpdateAgentToolPermissionsRequestDTO,
} from '@nexus/contracts';
import type { AgentIdentityContext, AuthenticatedUser } from '@nexus/shared';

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
  @ApiOperation({ summary: 'List agents scoped to the active organization' })
  async listAgents(@CurrentUser() user: AuthenticatedUser): Promise<{
    readonly organizationId: string;
    readonly items: readonly AgentResponseDTO[];
  }> {
    const items = await this.agentsService.listAgents(user.organizationId);
    return {
      organizationId: user.organizationId,
      items,
    };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({ summary: 'Create a least-privilege draft agent within the active organization' })
  async createAgent(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateAgentRequest)) body: CreateAgentRequestDTO
  ): Promise<AgentResponseDTO> {
    return this.agentsService.createAgent(user, body);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({ summary: 'Get agent identity details within the active organization' })
  async getAgent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string
  ): Promise<AgentResponseDTO> {
    return this.agentsService.getAgent(user.organizationId, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:delete')
  @ApiOperation({ summary: 'Soft-delete an agent within the active organization' })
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
