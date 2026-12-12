/**
 * @nexus/api - Cost Estimation & Projection Controller
 * Phase 39: Model Pricing Configuration, Real-Time Cost Calculation & Org History Endpoints
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  BudgetCheckRequest,
  type BudgetCheckRequestDTO,
  type BudgetCheckResponseDTO,
  type BudgetStatusResponseDTO,
  CostHistoryQuery,
  type CostHistoryQueryDTO,
  type CostHistoryResponseDTO,
  type CostModelDTO,
  type CostRecordResponseDTO,
  EstimateCostRequest,
  type EstimateCostRequestDTO,
  type EstimateCostResponseDTO,
  RecordCostEntryRequest,
  type RecordCostEntryRequestDTO,
  UpsertBudgetLimitRequest,
  type UpsertBudgetLimitRequestDTO,
  UpsertCostModelRequest,
  type UpsertCostModelRequestDTO,
} from '@nexus/contracts';
import type { AgentIdentityContext, AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentAgent } from '../agents/decorators/current-agent.decorator';
import { ActorAuthGuard } from '../agents/guards/actor-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { BudgetsService } from './budgets.service';
import { CostsService } from './costs.service';
import type { ProviderUsageSummary } from './costs.store';

@ApiTags('costs')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('costs')
export class CostsController {
  constructor(
    private readonly costsService: CostsService,
    private readonly budgetsService: BudgetsService
  ) {}

  @Get('executions/:executionId/provider-usage')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary: 'Provider-call usage with known costs and explicit pending/unpriced counts',
  })
  getProviderUsage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('executionId', new ParseUUIDPipe()) executionId: string
  ): Promise<ProviderUsageSummary> {
    return this.costsService.getProviderUsage(user.organizationId, executionId);
  }

  @Get('models')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary:
      'List effective per-model cost rates (built-in gpt-4o, claude-3-sonnet, llama3.1:8b & org overrides)',
  })
  async listModels(
    @CurrentUser() user: AuthenticatedUser
  ): Promise<{ readonly organizationId: string; readonly items: readonly CostModelDTO[] }> {
    const items = await this.costsService.listModels(user.organizationId);
    return {
      organizationId: user.organizationId,
      items,
    };
  }

  @Put('models/:modelName')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('settings:write')
  @ApiOperation({
    summary: 'Create or update custom per-1k token and per-request pricing for a model in USD',
  })
  async upsertModelPricing(
    @CurrentUser() user: AuthenticatedUser,
    @Param('modelName') modelName: string,
    @Body(new ZodValidationPipe(UpsertCostModelRequest)) body: UpsertCostModelRequestDTO
  ): Promise<CostModelDTO> {
    return this.costsService.upsertModelPricing({
      organizationId: user.organizationId,
      modelName,
      userId: user.userId,
      dto: body,
    });
  }

  @Post('estimate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ActorAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary:
      'Estimate LLM + tool + infra step cost and project remaining execution cost in USD (4 decimals)',
  })
  async estimateCost(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @CurrentAgent() agent: AgentIdentityContext | undefined,
    @Body(new ZodValidationPipe(EstimateCostRequest)) body: EstimateCostRequestDTO
  ): Promise<EstimateCostResponseDTO> {
    const organizationId = agent?.organizationId ?? user?.organizationId ?? '';
    return this.costsService.estimateAndProjectCost(organizationId, body);
  }

  @Post('records')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(ActorAuthGuard, PermissionsGuard)
  @RequirePermission('executions:write')
  @ApiOperation({
    summary: 'Record real-time execution cost entry and increment persisted execution totals',
  })
  async recordExecutionCost(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @CurrentAgent() agent: AgentIdentityContext | undefined,
    @Body(new ZodValidationPipe(RecordCostEntryRequest)) body: RecordCostEntryRequestDTO
  ): Promise<CostRecordResponseDTO> {
    const organizationId = agent?.organizationId ?? user?.organizationId ?? '';
    return this.costsService.recordExecutionCost(organizationId, body);
  }

  @Get('history')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary: 'Retrieve daily or monthly aggregated organization execution costs in USD',
  })
  async getCostHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(CostHistoryQuery)) query: CostHistoryQueryDTO
  ): Promise<CostHistoryResponseDTO> {
    return this.costsService.getCostHistory(user.organizationId, query);
  }

  @Get('budgets')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary: 'List organization and per-agent monthly budget statuses, alerts, and projections',
  })
  async listBudgets(@CurrentUser() user: AuthenticatedUser): Promise<{
    readonly organizationId: string;
    readonly items: readonly BudgetStatusResponseDTO[];
  }> {
    const items = await this.budgetsService.listBudgetStatuses(user.organizationId);
    return {
      organizationId: user.organizationId,
      items,
    };
  }

  @Put('budgets')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('settings:write')
  @ApiOperation({
    summary:
      'Configure hard monthly spending limit (80% warning alert, 100% execution block, carry-over)',
  })
  async upsertBudget(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(UpsertBudgetLimitRequest)) body: UpsertBudgetLimitRequestDTO,
    @Req() request: { readonly ip?: string | undefined }
  ): Promise<BudgetStatusResponseDTO> {
    return this.budgetsService.upsertBudgetLimit({
      user,
      dto: body,
      ipAddress: request.ip,
    });
  }

  @Post('budgets/check')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ActorAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({
    summary: 'Evaluate budget enforcement before an LLM call, tool call, or new execution start',
  })
  async checkBudget(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @CurrentAgent() agent: AgentIdentityContext | undefined,
    @Body(new ZodValidationPipe(BudgetCheckRequest)) body: BudgetCheckRequestDTO
  ): Promise<BudgetCheckResponseDTO> {
    const organizationId = agent?.organizationId ?? user?.organizationId ?? '';
    return this.budgetsService.checkBudget({
      organizationId,
      dto: body,
      actorUserId: user?.userId,
      actorEmail: user?.email,
    });
  }
}
