/**
 * @nexus/api - Executions RBAC & Agent Identity Controller
 * Phase 12 & Phase 13: Enforces executions:read, executions:approve, and executions:write (for users & agent credentials)
 */

import crypto from 'node:crypto';

import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  ApproveExecutionRequest,
  type ApproveExecutionRequestDTO,
  CreateExecutionRequest,
  type CreateExecutionRequestDTO,
  type ExecutionResponseDTO,
  StartIncidentWorkflowRequest,
  type StartIncidentWorkflowRequestDTO,
  type StartIncidentWorkflowResponseDTO,
} from '@nexus/contracts';
import { Observability } from '@nexus/observability';
import {
  type AgentIdentityContext,
  type AuthenticatedUser,
  asExecutionId,
  asOrganizationId,
  asWorkflowVersionId,
} from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentAgent } from '../agents/decorators/current-agent.decorator';
import { ActorAuthGuard } from '../agents/guards/actor-auth.guard';
import { AuditService } from '../audit/audit.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { IdempotentRoute, IdempotencyInterceptor } from '../idempotency/idempotency.interceptor';
import { TemporalService } from '../temporal/temporal.service';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';
import { WorkflowsService } from '../workflows/workflows.service';

export interface ExecutionCreatedWithTraceResponse extends ExecutionResponseDTO {
  readonly agentId?: string | undefined;
  readonly traceSpanId: string;
}

@ApiTags('executions')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('executions')
export class ExecutionsController {
  private readonly observability = new Observability();

  constructor(
    private readonly auditService: AuditService,
    private readonly workflowsService: WorkflowsService,
    private readonly temporalService: TemporalService
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({ summary: 'List executions scoped to the active organization' })
  listExecutions(@CurrentUser() user: AuthenticatedUser): {
    readonly organizationId: string;
    readonly items: readonly unknown[];
  } {
    return {
      organizationId: user.organizationId,
      items: [],
    };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(ActorAuthGuard, PermissionsGuard)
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
  ): Promise<ExecutionCreatedWithTraceResponse> {
    const organizationId = agent?.organizationId ?? user?.organizationId ?? '';

    if (agent !== undefined && body.agentId !== undefined && body.agentId !== agent.agentId) {
      const reason = `Agent impersonation denied: agent "${agent.agentId}" cannot start execution as "${body.agentId}"`;
      await this.auditService.recordPermissionDenied({
        organizationId: agent.organizationId,
        actorUserId: null,
        actorEmail: `agent:${agent.agentId}`,
        action: 'POST',
        resource: '/api/v1/executions',
        requiredPermission: 'executions:write',
        reason,
      });
      throw new ForbiddenException(reason);
    }

    const workflowVersion = await this.workflowsService.assertWorkflowVersionExists(
      organizationId,
      body.workflowVersionId
    );

    const effectiveAgentId = agent?.agentId ?? body.agentId;
    const executionId = crypto.randomUUID();
    const { result, span } = await this.observability.withAgentSpan(
      'execution.create',
      {
        executionId: asExecutionId(executionId),
        workflowId: workflowVersion.workflowId,
        workflowVersionId: asWorkflowVersionId(workflowVersion.id),
        organizationId: asOrganizationId(organizationId),
        agentId: effectiveAgentId,
        credentialId: agent?.credentialId,
        actorType: agent !== undefined ? 'agent' : 'user',
      },
      () => ({
        id: executionId,
        workflowVersionId: workflowVersion.id,
        organizationId,
        status: 'pending' as const,
        startedAt: new Date().toISOString(),
        totalCost: 0,
        totalTokens: 0,
        ...(effectiveAgentId !== undefined ? { agentId: effectiveAgentId } : {}),
      })
    );

    return {
      ...result,
      traceSpanId: span.id,
    };
  }

  @Post('workflows/incident')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(ActorAuthGuard, PermissionsGuard)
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
  @UseGuards(JwtAuthGuard, PermissionsGuard)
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
}
