/**
 * @nexus/api - Agents RBAC Controller
 * Phase 12: Enforces fine-grained RBAC permissions on /agents endpoints (full CRUD in Phase 14)
 */

import crypto from 'node:crypto';

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  type AgentResponseDTO,
  CreateAgentRequest,
  type CreateAgentRequestDTO,
  UUIDSchema,
} from '@nexus/contracts';
import type { AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

@ApiTags('agents')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('agents')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AgentsController {
  @Get()
  @RequirePermission('agents:read')
  @ApiOperation({ summary: 'List agents scoped to the active organization' })
  listAgents(@CurrentUser() user: AuthenticatedUser): {
    readonly organizationId: string;
    readonly items: readonly AgentResponseDTO[];
  } {
    return {
      organizationId: user.organizationId,
      items: [],
    };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('agents:write')
  @ApiOperation({ summary: 'Create a draft agent within the active organization' })
  createAgent(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateAgentRequest)) body: CreateAgentRequestDTO
  ): AgentResponseDTO {
    const now = new Date().toISOString();
    return {
      id: crypto.randomUUID(),
      organizationId: user.organizationId,
      name: body.name,
      description: body.description,
      status: 'draft',
      version: 1,
      modelConfig: body.modelConfig,
      toolPermissions: body.toolPermissions,
      budgetLimit: body.budgetLimit,
      createdBy: user.userId,
      createdAt: now,
      updatedAt: now,
    };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('agents:delete')
  @ApiOperation({ summary: 'Delete an agent within the active organization' })
  deleteAgent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(UUIDSchema)) id: string
  ): {
    readonly deleted: boolean;
    readonly id: string;
    readonly organizationId: string;
  } {
    return {
      deleted: true,
      id,
      organizationId: user.organizationId,
    };
  }
}
