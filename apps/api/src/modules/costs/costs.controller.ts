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
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  type CostHistoryResponseDTO,
  CostHistoryQuery,
  type CostHistoryQueryDTO,
  type CostModelDTO,
  type CostRecordResponseDTO,
  EstimateCostRequest,
  type EstimateCostRequestDTO,
  type EstimateCostResponseDTO,
  RecordCostEntryRequest,
  type RecordCostEntryRequestDTO,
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

import { CostsService } from './costs.service';

@ApiTags('costs')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('costs')
export class CostsController {
  constructor(private readonly costsService: CostsService) {}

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
}
