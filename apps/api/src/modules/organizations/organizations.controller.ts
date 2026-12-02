/**
 * @nexus/api - Organizations Controller
 * Phase 11: Multi-tenant organization creation, settings, membership, and email invites
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  AcceptOrganizationInviteRequest,
  type AcceptOrganizationInviteRequestDTO,
  CreateOrganizationRequest,
  type CreateOrganizationRequestDTO,
  InviteMemberRequest,
  type InviteMemberRequestDTO,
  type OrganizationInviteCreatedResponseDTO,
  type OrganizationInviteResponseDTO,
  type OrganizationMemberResponseDTO,
  type OrganizationResponseDTO,
  UpdateOrganizationSettingsRequest,
  type UpdateOrganizationSettingsRequestDTO,
} from '@nexus/contracts';
import type { AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';

import { TenantGuard } from './guards/tenant.guard';
import { OrganizationsService } from './organizations.service';

@ApiTags('organizations')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override (validated against membership)',
})
@Controller('organizations')
@UseGuards(JwtAuthGuard)
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new organization and assign the creator as owner/admin' })
  async createOrganization(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateOrganizationRequest)) body: CreateOrganizationRequestDTO
  ): Promise<OrganizationResponseDTO> {
    return this.organizationsService.createOrganization(user, body);
  }

  @Get()
  @ApiOperation({ summary: 'List organizations accessible to the authenticated user' })
  async listMyOrganizations(
    @CurrentUser() user: AuthenticatedUser
  ): Promise<readonly OrganizationResponseDTO[]> {
    return this.organizationsService.listMyOrganizations(user);
  }

  @Post('invites/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Accept a pending email-based organization invitation' })
  async acceptInvite(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(AcceptOrganizationInviteRequest))
    body: AcceptOrganizationInviteRequestDTO
  ): Promise<OrganizationMemberResponseDTO> {
    return this.organizationsService.acceptInvite(user, body.token);
  }

  @Get(':id')
  @UseGuards(TenantGuard)
  @ApiOperation({ summary: 'Get details and settings for the active tenant organization' })
  async getOrganization(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<OrganizationResponseDTO> {
    return this.organizationsService.getOrganization(user.organizationId, id);
  }

  @Patch(':id/settings')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('admin')
  @ApiOperation({
    summary: 'Update organization budget limits, retention policies, and allowed regions',
  })
  async updateSettings(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(UpdateOrganizationSettingsRequest))
    body: UpdateOrganizationSettingsRequestDTO
  ): Promise<OrganizationResponseDTO> {
    return this.organizationsService.updateSettings(user.organizationId, id, body);
  }

  @Get(':id/members')
  @UseGuards(TenantGuard)
  @ApiOperation({ summary: 'List members belonging to the active tenant organization' })
  async listMembers(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<readonly OrganizationMemberResponseDTO[]> {
    return this.organizationsService.listMembers(user.organizationId, id);
  }

  @Post(':id/invites')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('admin')
  @ApiOperation({ summary: 'Create an email-based member invitation for the organization' })
  async inviteMember(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(InviteMemberRequest)) body: InviteMemberRequestDTO
  ): Promise<OrganizationInviteCreatedResponseDTO> {
    return this.organizationsService.inviteMember(user, id, body);
  }

  @Get(':id/invites')
  @UseGuards(TenantGuard, RolesGuard)
  @Roles('admin')
  @ApiOperation({ summary: 'List organization member invitations' })
  async listInvites(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<readonly OrganizationInviteResponseDTO[]> {
    return this.organizationsService.listInvites(user.organizationId, id);
  }
}
