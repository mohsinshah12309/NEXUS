/**
 * @nexus/api - Incidents REST Controller
 * Phase 20: POST /incidents, GET /incidents, GET /incidents/:id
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
  CreateIncidentRequest,
  type CreateIncidentRequestDTO,
  type CreateIncidentResponseDTO,
  type IncidentResponseDTO,
  ListIncidentsQuery,
  type ListIncidentsQueryDTO,
} from '@nexus/contracts';
import type { AgentIdentityContext, AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentAgent } from '../agents/decorators/current-agent.decorator';
import { ActorAuthGuard } from '../agents/guards/actor-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { IncidentsService } from './incidents.service';

@ApiTags('incidents')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('incidents')
export class IncidentsController {
  constructor(private readonly incidentsService: IncidentsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(ActorAuthGuard, PermissionsGuard)
  @RequirePermission('executions:write')
  @ApiOperation({
    summary:
      'Create an incident with fingerprint deduplication and optional auto-approve workflow trigger',
  })
  async createIncident(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @CurrentAgent() agent: AgentIdentityContext | undefined,
    @Body(new ZodValidationPipe(CreateIncidentRequest)) body: CreateIncidentRequestDTO
  ): Promise<CreateIncidentResponseDTO> {
    const organizationId = agent?.organizationId ?? user?.organizationId ?? '';
    return this.incidentsService.createIncident({
      organizationId,
      dto: body,
      createdBy: user?.userId ?? null,
    });
  }

  @Get()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({ summary: 'List incidents scoped to the active organization' })
  async listIncidents(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(ListIncidentsQuery)) query: ListIncidentsQueryDTO
  ): Promise<{
    readonly organizationId: string;
    readonly items: readonly IncidentResponseDTO[];
  }> {
    const items = await this.incidentsService.listIncidents(user.organizationId, query);
    return {
      organizationId: user.organizationId,
      items,
    };
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({ summary: 'Get an incident and its linked execution/Temporal workflow summary' })
  async getIncident(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') incidentId: string
  ): Promise<IncidentResponseDTO> {
    return this.incidentsService.getIncidentById(user.organizationId, incidentId);
  }
}
