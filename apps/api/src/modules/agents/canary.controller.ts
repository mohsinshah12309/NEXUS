/**
 * @nexus/api - Canary Deployment HTTP Controller
 * Phase 48: /agents/:id/canary routes for rollout configuration, traffic routing & evaluation
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  type CanaryDeploymentResponseDTO,
  type CanaryEvaluationResponseDTO,
  type CanaryRouteResponseDTO,
  RecordCanarySampleRequest,
  type RecordCanarySampleRequestDTO,
  RouteCanaryRequest,
  type RouteCanaryRequestDTO,
  StartCanaryDeploymentRequest,
  type StartCanaryDeploymentRequestDTO,
} from '@nexus/contracts';
import type { AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { CanaryService } from './canary.service';

@ApiTags('Canary Deployments')
@ApiBearerAuth()
@Controller('agents/:id/canary')
export class CanaryController {
  constructor(private readonly canaryService: CanaryService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({ summary: 'Start a percentage-based canary deployment for an agent' })
  async startCanary(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') agentId: string,
    @Body(new ZodValidationPipe(StartCanaryDeploymentRequest))
    body: StartCanaryDeploymentRequestDTO
  ): Promise<CanaryDeploymentResponseDTO> {
    return this.canaryService.startCanary(user, agentId, body);
  }

  @Get()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({ summary: 'Get active canary deployment and live comparison metrics' })
  async getActiveCanary(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') agentId: string
  ): Promise<{ readonly activeCanary: CanaryDeploymentResponseDTO | null }> {
    const activeCanary = await this.canaryService.getActiveCanary(user.organizationId, agentId);
    return { activeCanary };
  }

  @Get('history')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({ summary: 'List historical canary rollouts and outcomes for an agent' })
  async listCanaryHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') agentId: string
  ): Promise<{ readonly items: readonly CanaryDeploymentResponseDTO[] }> {
    const items = await this.canaryService.listCanaryHistory(user.organizationId, agentId);
    return { items };
  }

  @Post('route')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({
    summary: 'Deterministically assign an incident key to canary vs baseline cohort',
  })
  async routeTraffic(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') agentId: string,
    @Body(new ZodValidationPipe(RouteCanaryRequest)) body: RouteCanaryRequestDTO
  ): Promise<CanaryRouteResponseDTO> {
    return this.canaryService.routeTraffic(user.organizationId, agentId, body.incidentKey);
  }

  @Post('record-sample')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({
    summary:
      'Record baseline/canary sample metrics and trigger auto-rollback or auto-promote when thresholds trigger',
  })
  async recordSample(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') agentId: string,
    @Body(new ZodValidationPipe(RecordCanarySampleRequest)) body: RecordCanarySampleRequestDTO
  ): Promise<CanaryEvaluationResponseDTO> {
    return this.canaryService.recordSampleAndEvaluate(user, agentId, body);
  }

  @Post('evaluate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({ summary: 'Evaluate active canary health against success criteria' })
  async evaluateCanary(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') agentId: string
  ): Promise<CanaryEvaluationResponseDTO> {
    return this.canaryService.evaluateActiveCanary(user, agentId);
  }
}
