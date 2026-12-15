/**
 * @nexus/api - Executions RBAC, Agent Identity & History Controller
 * Phases 12, 13, 18, 29 & 32: Persisted Executions, Immutable Steps, Filters, Export, Retention & Soft Delete
 */

import crypto from 'node:crypto';

import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  ApproveExecutionRequest,
  type ApproveExecutionRequestDTO,
  CheckpointReplayRequest,
  type CheckpointReplayRequestDTO,
  type CheckpointReplayResponseDTO,
  CreateExecutionRequest,
  type CreateExecutionRequestDTO,
  type ExecutionCostBreakdownResponseDTO,
  type ExecutionDetailsResponseDTO,
  type ExecutionHistoryItemResponseDTO,
  type ExecutionReplayTimelineResponseDTO,
  type ExecutionSearchResponseDTO,
  ExecutionStatsQuery,
  type ExecutionStatsQueryDTO,
  type ExecutionStatsResponseDTO,
  type ExecutionStepResponseDTO,
  ListExecutionStepsQuery,
  type ListExecutionStepsQueryDTO,
  ListExecutionsQuery,
  type ListExecutionsQueryDTO,
  PruneExecutionRetentionRequest,
  type PruneExecutionRetentionRequestDTO,
  type PruneExecutionRetentionResponseDTO,
  RecordExecutionStepRequest,
  type RecordExecutionStepRequestDTO,
  type ReplayStepSnapshotDTO,
  ResumeExecutionRequest,
  type ResumeExecutionRequestDTO,
  type ResumeExecutionResponseDTO,
  SearchExecutionsQuery,
  type SearchExecutionsQueryDTO,
  StartIncidentWorkflowRequest,
  type StartIncidentWorkflowRequestDTO,
  type StartIncidentWorkflowResponseDTO,
  UpdateExecutionStatusRequest,
  type UpdateExecutionStatusRequestDTO,
} from '@nexus/contracts';
import { type ExportedTraceJson, Observability } from '@nexus/observability';
import {
  type AgentIdentityContext,
  type AuthenticatedUser,
  asExecutionId,
  asOrganizationId,
} from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentAgent } from '../agents/decorators/current-agent.decorator';
import { ActorAuthGuard } from '../agents/guards/actor-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { IdempotentRoute, IdempotencyInterceptor } from '../idempotency/idempotency.interceptor';
import { TemporalService } from '../temporal/temporal.service';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';
import { WorkflowsService } from '../workflows/workflows.service';

import { CheckpointResumeService } from './checkpoint-resume.service';
import { type ExecutionCreatedWithTrace, ExecutionsService } from './executions.service';
import { ReplayService } from './replay.service';
import { SharedRateLimitGuard } from './shared-rate-limit.guard';
import { SloInterceptor } from './slo.interceptor';

interface RequestWithIp {
  readonly ip?: string | undefined;
}

interface HeaderWritableResponse {
  setHeader(name: string, value: string): void;
}

@ApiTags('executions')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('executions')
@UseInterceptors(SloInterceptor)
export class ExecutionsController {
  private readonly observability = new Observability();

  constructor(
    private readonly executionsService: ExecutionsService,
    private readonly workflowsService: WorkflowsService,
    private readonly temporalService: TemporalService,
    private readonly replayService: ReplayService,
    @Optional() private readonly checkpointResumeService?: CheckpointResumeService
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary:
      'List executions scoped to the active organization with agent, workflow, status, and date-range filters',
  })
  async listExecutions(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(ListExecutionsQuery)) query: ListExecutionsQueryDTO
  ): Promise<{
    readonly organizationId: string;
    readonly items: readonly ExecutionHistoryItemResponseDTO[];
  }> {
    const items = await this.executionsService.listExecutions(user.organizationId, query);
    return {
      organizationId: user.organizationId,
      items,
    };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(ActorAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:write')
  @UseInterceptors(IdempotencyInterceptor)
  @IdempotentRoute({ required: false })
  @ApiOperation({
    summary:
      'Create an execution using user permissions or a scoped agent credential with executions:write',
  })
  async createExecution(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @CurrentAgent() agent: AgentIdentityContext | undefined,
    @Body(new ZodValidationPipe(CreateExecutionRequest)) body: CreateExecutionRequestDTO
  ): Promise<ExecutionCreatedWithTrace> {
    return this.executionsService.createExecution({ user, agent, dto: body });
  }

  @Post('workflows/incident')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(ActorAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:write')
  @ApiOperation({
    summary:
      'Start durable IncidentInvestigationWorkflow execution on Temporal task queue nexus-incident-queue',
  })
  async startIncidentWorkflow(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @CurrentAgent() agent: AgentIdentityContext | undefined,
    @Body(new ZodValidationPipe(StartIncidentWorkflowRequest)) body: StartIncidentWorkflowRequestDTO
  ): Promise<StartIncidentWorkflowResponseDTO> {
    const organizationId = agent?.organizationId ?? user?.organizationId ?? '';
    const executionId = body.executionId ?? crypto.randomUUID();

    if (body.workflowVersionId !== undefined) {
      await this.workflowsService.assertWorkflowVersionExists(
        organizationId,
        body.workflowVersionId
      );
    }

    const started = await this.temporalService.startIncidentInvestigationWorkflow({
      executionId,
      incidentId: body.incidentId,
      organizationId,
      title: body.title,
      description: body.description,
      severity: body.severity,
      affectedServices: body.affectedServices,
      workflowVersionId: body.workflowVersionId,
    });

    this.observability.createSpan('execution.temporal.start', {
      executionId: asExecutionId(executionId),
      organizationId: asOrganizationId(organizationId),
      ...(agent !== undefined ? { agentId: agent.agentId, credentialId: agent.credentialId } : {}),
      actorType: agent !== undefined ? 'agent' : 'user',
    });

    return {
      executionId,
      incidentId: body.incidentId,
      organizationId,
      workflowId: started.workflowId,
      runId: started.runId,
      namespace: started.namespace,
      taskQueue: started.taskQueue,
      status: 'started',
    };
  }

  @Post('approve')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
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

  @Post('retention/prune')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('settings:write')
  @ApiOperation({
    summary:
      'Enforce per-organization execution history retention policy (default 90 days) via soft delete',
  })
  async pruneRetention(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(PruneExecutionRetentionRequest))
    body: PruneExecutionRetentionRequestDTO,
    @Req() request: RequestWithIp
  ): Promise<PruneExecutionRetentionResponseDTO> {
    return this.executionsService.pruneByRetentionPolicy({
      user,
      dryRun: body.dryRun,
      ipAddress: request.ip,
    });
  }

  @Get('search')
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary:
      'Full-text search across execution inputs, step inputs, outputs, and errors (default 20 per page)',
  })
  async searchExecutions(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(SearchExecutionsQuery)) query: SearchExecutionsQueryDTO
  ): Promise<ExecutionSearchResponseDTO> {
    return this.executionsService.searchExecutions(user.organizationId, query);
  }

  @Get('stats')
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary: 'Aggregate execution success rate, average duration, and cost per organization',
  })
  async getExecutionStats(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(ExecutionStatsQuery)) query: ExecutionStatsQueryDTO
  ): Promise<ExecutionStatsResponseDTO> {
    return this.executionsService.getExecutionStats(user.organizationId, query);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:read')
  @ApiOperation({ summary: 'Get persisted execution record along with immutable step timeline' })
  async getExecution(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') executionId: string,
    @Query('includeDeleted') includeDeletedRaw?: string
  ): Promise<ExecutionDetailsResponseDTO> {
    return this.executionsService.getExecutionDetails(
      user.organizationId,
      executionId,
      includeDeletedRaw === 'true'
    );
  }

  @Get(':id/trace')
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary: 'Return OpenTelemetry trace JSON with waterfall spans and category breakdown',
  })
  async getExecutionTrace(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') executionId: string
  ): Promise<ExportedTraceJson> {
    return this.executionsService.getExecutionTraceJson(user.organizationId, executionId);
  }

  @Get(':id/cost')
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary: 'Return execution cost breakdown across LLM, tool, and infrastructure charges',
  })
  async getExecutionCost(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') executionId: string
  ): Promise<ExecutionCostBreakdownResponseDTO> {
    return this.executionsService.getExecutionCostBreakdown(user.organizationId, executionId);
  }

  @Get(':id/steps')
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary: 'List paginated immutable execution steps for an execution in chronological order',
  })
  async listExecutionSteps(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') executionId: string,
    @Query(new ZodValidationPipe(ListExecutionStepsQuery)) query: ListExecutionStepsQueryDTO
  ): Promise<{
    readonly executionId: string;
    readonly items: readonly ExecutionStepResponseDTO[];
    readonly page: number;
    readonly limit: number;
    readonly total: number;
    readonly totalPages: number;
  }> {
    const result = await this.executionsService.listSteps(
      user.organizationId,
      executionId,
      query.includeDeleted === true,
      { page: query.page, limit: query.limit }
    );
    return {
      executionId,
      ...result,
    };
  }

  @Post(':id/steps')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(ActorAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:write')
  @ApiOperation({
    summary: 'Append an immutable execution step record to persisted execution history',
  })
  async appendExecutionStep(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @CurrentAgent() agent: AgentIdentityContext | undefined,
    @Param('id') executionId: string,
    @Body(new ZodValidationPipe(RecordExecutionStepRequest)) body: RecordExecutionStepRequestDTO
  ): Promise<ExecutionStepResponseDTO> {
    const organizationId = agent?.organizationId ?? user?.organizationId ?? '';
    return this.executionsService.appendStep(organizationId, executionId, body);
  }

  @Patch(':id/status')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ActorAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:write')
  @ApiOperation({ summary: 'Update execution lifecycle status, cost, and token totals' })
  async updateExecutionStatus(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @CurrentAgent() agent: AgentIdentityContext | undefined,
    @Param('id') executionId: string,
    @Body(new ZodValidationPipe(UpdateExecutionStatusRequest)) body: UpdateExecutionStatusRequestDTO
  ): Promise<ExecutionHistoryItemResponseDTO> {
    const organizationId = agent?.organizationId ?? user?.organizationId ?? '';
    return this.executionsService.updateExecutionStatus(organizationId, executionId, body);
  }

  @Get(':id/export')
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:read')
  @ApiOperation({ summary: 'Export execution history and immutable steps as JSON or CSV download' })
  async exportExecutionHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') executionId: string,
    @Query('format') rawFormat: string | undefined,
    @Res({ passthrough: true }) res: HeaderWritableResponse
  ): Promise<string> {
    const format = rawFormat === undefined ? 'json' : rawFormat.trim().toLowerCase();
    if (format !== 'json' && format !== 'csv') {
      throw new BadRequestException('Invalid export format: expected "json" or "csv"');
    }

    const exported = await this.executionsService.exportExecutionHistory(
      user.organizationId,
      executionId,
      format
    );
    res.setHeader('Content-Type', exported.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
    return exported.body;
  }

  @Get(':id/replay')
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary:
      'Deterministically reconstruct execution timeline with step-by-step state before/after without side effects',
  })
  async getExecutionReplay(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') executionId: string
  ): Promise<ExecutionReplayTimelineResponseDTO> {
    return this.replayService.reconstructTimeline(user.organizationId, executionId);
  }

  @Get(':id/replay/steps/:stepId')
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary:
      'Inspect a single persisted step during time-travel replay (input, output, error, state)',
  })
  async inspectReplayStep(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') executionId: string,
    @Param('stepId') stepId: string
  ): Promise<ReplayStepSnapshotDTO> {
    return this.replayService.inspectStep(user.organizationId, executionId, { stepId });
  }

  @Post(':id/replay/checkpoint')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:write')
  @ApiOperation({
    summary:
      'Start a new execution from a historical step N checkpoint with fresh idempotency keys (never modifies source data)',
  })
  async replayFromCheckpoint(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') executionId: string,
    @Body(new ZodValidationPipe(CheckpointReplayRequest)) body: CheckpointReplayRequestDTO,
    @Req() request: RequestWithIp
  ): Promise<CheckpointReplayResponseDTO> {
    return this.replayService.createExecutionFromCheckpoint({
      user,
      sourceExecutionId: executionId,
      dto: body,
      ipAddress: request.ip,
    });
  }

  @Post(':id/resume')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:write')
  @ApiOperation({
    summary:
      'Resume an interrupted execution from last completed step (max 10 resumes, regenerates expired keys)',
  })
  async resumeExecution(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') executionId: string,
    @Body(new ZodValidationPipe(ResumeExecutionRequest)) body: ResumeExecutionRequestDTO,
    @Req() request: RequestWithIp
  ): Promise<ResumeExecutionResponseDTO> {
    if (this.checkpointResumeService === undefined) {
      throw new BadRequestException('CheckpointResumeService unavailable');
    }
    return this.checkpointResumeService.resumeFromCheckpoint({
      user,
      executionId,
      dto: body,
      ipAddress: request.ip,
    });
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard, SharedRateLimitGuard)
  @RequirePermission('executions:write')
  @ApiOperation({
    summary: 'Soft delete an execution record while retaining immutable audit and compliance steps',
  })
  async softDeleteExecution(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') executionId: string,
    @Req() request: RequestWithIp
  ): Promise<ExecutionHistoryItemResponseDTO> {
    return this.executionsService.softDeleteExecution({
      user,
      executionId,
      ipAddress: request.ip,
    });
  }
}
