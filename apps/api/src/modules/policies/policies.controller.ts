/**
 * @nexus/api - Policy Engine REST Controller
 * Phase 28: Versioned Policy-as-Code Management & Fast Evaluation
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  CreatePolicyVersionRequest,
  type CreatePolicyVersionRequestDTO,
  EvaluatePolicyRequest,
  type EvaluatePolicyRequestDTO,
  type OrganizationPolicyResponseDTO,
  type PolicyEvaluationResponseDTO,
} from '@nexus/contracts';
import type { AuthenticatedUser, PolicyRuleDefinition } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { PoliciesService } from './policies.service';

interface RequestWithIp {
  readonly ip?: string | undefined;
}

@ApiTags('policies')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('policies')
export class PoliciesController {
  constructor(private readonly policiesService: PoliciesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('settings:write')
  @ApiOperation({
    summary: 'Create or publish a new version of an organization Policy-as-Code ruleset',
  })
  async createPolicyVersion(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreatePolicyVersionRequest)) body: CreatePolicyVersionRequestDTO,
    @Req() request: RequestWithIp
  ): Promise<OrganizationPolicyResponseDTO> {
    return this.policiesService.createPolicyVersion({
      user,
      dto: body,
      ipAddress: request.ip,
    });
  }

  @Get()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({ summary: 'List built-in policies and active organization policy versions' })
  async listPolicies(@CurrentUser() user: AuthenticatedUser): Promise<{
    readonly organizationId: string;
    readonly builtinRules: readonly PolicyRuleDefinition[];
    readonly items: readonly OrganizationPolicyResponseDTO[];
  }> {
    const result = await this.policiesService.listPolicies(user.organizationId);
    return {
      organizationId: user.organizationId,
      builtinRules: result.builtinRules,
      items: result.policies,
    };
  }

  @Get(':name/versions')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({ summary: 'List immutable policy versions for a given policy name' })
  async listVersions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('name') name: string
  ): Promise<{
    readonly organizationId: string;
    readonly policyName: string;
    readonly versions: readonly OrganizationPolicyResponseDTO[];
  }> {
    const versions = await this.policiesService.listPolicyVersions(user.organizationId, name);
    return {
      organizationId: user.organizationId,
      policyName: name,
      versions,
    };
  }

  @Post('evaluate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('executions:read')
  @ApiOperation({ summary: 'Deterministically evaluate an ActionRequest against active policies' })
  async evaluate(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(EvaluatePolicyRequest)) body: EvaluatePolicyRequestDTO
  ): Promise<PolicyEvaluationResponseDTO> {
    return this.policiesService.evaluateAction({
      user,
      dto: body,
    });
  }
}
