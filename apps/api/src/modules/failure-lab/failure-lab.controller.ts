/**
 * @nexus/api - Failure Lab HTTP Controller
 * Phase 54: /failure-lab/experiments endpoints for chaos injection & resilience telemetry
 */

import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  type ChaosExperimentResponseDTO,
  RunChaosExperimentRequest,
  type RunChaosExperimentRequestDTO,
} from '@nexus/contracts';
import type { AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { FailureLabService } from './failure-lab.service';

@ApiTags('Failure Lab')
@ApiBearerAuth()
@Controller('failure-lab/experiments')
export class FailureLabController {
  constructor(private readonly failureLabService: FailureLabService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('settings:write')
  @ApiOperation({
    summary: 'Execute a chaos injection experiment (restricted to staging/sandbox by default)',
  })
  async runExperiment(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(RunChaosExperimentRequest)) body: RunChaosExperimentRequestDTO
  ): Promise<ChaosExperimentResponseDTO> {
    return this.failureLabService.runExperiment(user, body);
  }

  @Get()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({ summary: 'List chaos experiment results and aggregate resilience score' })
  async listExperiments(@CurrentUser() user: AuthenticatedUser): Promise<{
    readonly items: readonly ChaosExperimentResponseDTO[];
    readonly overallResilienceScorePct: number;
  }> {
    return this.failureLabService.listExperiments(user.organizationId);
  }
}
