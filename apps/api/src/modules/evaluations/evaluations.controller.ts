/**
 * @nexus/api - Offline Evaluations Controller
 * Phase 41 & 42: Evaluation Cases & Offline Run API
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  ConfigureDriftMonitorRequest,
  type ConfigureDriftMonitorRequestDTO,
  CreateEvaluationCaseRequest,
  type CreateEvaluationCaseRequestDTO,
  EvaluateOnlineExecutionRequest,
  type EvaluateOnlineExecutionRequestDTO,
  type EvaluationCaseResponseDTO,
  type OfflineEvaluationReportResponseDTO,
  type OnlineDriftReportResponseDTO,
  RunOfflineEvaluationRequest,
  type RunOfflineEvaluationRequestDTO,
} from '@nexus/contracts';
import type { AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { EvaluationsService } from './evaluations.service';
import { OnlineEvaluationService } from './online-evaluation.service';

@ApiTags('evaluations')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('evaluations')
export class EvaluationsController {
  constructor(
    private readonly evaluationsService: EvaluationsService,
    @Optional() private readonly onlineEvaluationService?: OnlineEvaluationService
  ) {}

  @Post('datasets/seed')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({
    summary:
      'Seed persisted evaluation cases from docs/evaluations/test-datasets.json (v1.0 or v1.1)',
  })
  async seedDataset(
    @CurrentUser() user: AuthenticatedUser,
    @Query('version') version?: string
  ): Promise<{ readonly datasetVersion: string; readonly importedCount: number }> {
    return this.evaluationsService.seedDatasetVersion({
      organizationId: user.organizationId,
      userId: user.userId,
      version,
    });
  }

  @Post('cases')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({ summary: 'Create or update an evaluation test case in the active organization' })
  async upsertCase(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateEvaluationCaseRequest)) body: CreateEvaluationCaseRequestDTO
  ): Promise<EvaluationCaseResponseDTO> {
    return this.evaluationsService.upsertEvaluationCase({
      organizationId: user.organizationId,
      userId: user.userId,
      dto: body,
    });
  }

  @Get('cases')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({ summary: 'List evaluation test cases filtered by datasetVersion or category' })
  async listCases(
    @CurrentUser() user: AuthenticatedUser,
    @Query('datasetVersion') datasetVersion?: string,
    @Query('category') category?: string
  ): Promise<{
    readonly organizationId: string;
    readonly items: readonly EvaluationCaseResponseDTO[];
  }> {
    const items = await this.evaluationsService.listEvaluationCases({
      organizationId: user.organizationId,
      datasetVersion,
      category,
    });
    return {
      organizationId: user.organizationId,
      items,
    };
  }

  @Post('runs')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({
    summary: 'Execute offline evaluation suite (exact/fuzzy/llm_judge) & compute regression report',
  })
  async runOfflineEvaluation(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(RunOfflineEvaluationRequest)) body: RunOfflineEvaluationRequestDTO
  ): Promise<OfflineEvaluationReportResponseDTO> {
    return this.evaluationsService.runOfflineEvaluation({
      organizationId: user.organizationId,
      userId: user.userId,
      dto: body,
    });
  }

  @Get('runs')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({ summary: 'List evaluation run reports for the active organization' })
  async listRuns(
    @CurrentUser() user: AuthenticatedUser,
    @Query('agentVersionId') agentVersionId?: string
  ): Promise<{
    readonly organizationId: string;
    readonly items: readonly OfflineEvaluationReportResponseDTO[];
  }> {
    const items = await this.evaluationsStoreList(user.organizationId, agentVersionId);
    return {
      organizationId: user.organizationId,
      items,
    };
  }

  private async evaluationsStoreList(
    organizationId: string,
    agentVersionId?: string
  ): Promise<readonly OfflineEvaluationReportResponseDTO[]> {
    return this.evaluationsService.listEvaluationRuns(organizationId, agentVersionId);
  }

  @Get('runs/:id')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({ summary: 'Retrieve full offline evaluation run report by ID' })
  async getRun(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') runId: string
  ): Promise<OfflineEvaluationReportResponseDTO> {
    return this.evaluationsService.getEvaluationRun(user.organizationId, runId);
  }

  @Put('online/config')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({
    summary: 'Configure 10% online evaluation sampling, 5pp drift threshold & auto-pause policy',
  })
  async configureOnlineDrift(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(ConfigureDriftMonitorRequest))
    body: ConfigureDriftMonitorRequestDTO
  ): Promise<OnlineDriftReportResponseDTO> {
    if (this.onlineEvaluationService === undefined) {
      throw new Error('OnlineEvaluationService not initialized');
    }
    return this.onlineEvaluationService.configureDriftMonitor({
      organizationId: user.organizationId,
      dto: body,
    });
  }

  @Post('online/sample')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({
    summary:
      'Sample real execution for online evaluation against human baseline & check weekly drift',
  })
  async evaluateOnlineSample(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(EvaluateOnlineExecutionRequest))
    body: EvaluateOnlineExecutionRequestDTO
  ): Promise<{ readonly sampled: boolean; readonly report: OnlineDriftReportResponseDTO }> {
    if (this.onlineEvaluationService === undefined) {
      throw new Error('OnlineEvaluationService not initialized');
    }
    return this.onlineEvaluationService.evaluateExecutionSample({
      organizationId: user.organizationId,
      dto: body,
      actorUserId: user.userId,
      actorEmail: user.email,
    });
  }

  @Get('online/drift')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({
    summary: 'Get weekly online drift detection report and daily trend lines for an agent',
  })
  async getOnlineDrift(
    @CurrentUser() user: AuthenticatedUser,
    @Query('agentId') agentId: string
  ): Promise<OnlineDriftReportResponseDTO> {
    if (this.onlineEvaluationService === undefined) {
      throw new Error('OnlineEvaluationService not initialized');
    }
    return this.onlineEvaluationService.getDriftReport(user.organizationId, agentId);
  }
}
