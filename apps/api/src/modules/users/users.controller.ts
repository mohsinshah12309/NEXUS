/**
 * @nexus/api - Users & RBAC Controller
 * Phase 12: /users, /users/:id/roles, /users/:id/permissions, /users/audit-logs
 */

import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  AssignUserRolesRequest,
  type AssignUserRolesRequestDTO,
  type AuditLogResponseDTO,
  type OrgUserResponseDTO,
  type UserPermissionsResponseDTO,
  type UserRolesResponseDTO,
} from '@nexus/contracts';
import type { AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { AuditService } from '../audit/audit.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

import { RequirePermission } from './decorators/require-permission.decorator';
import { PermissionsGuard } from './guards/permissions.guard';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('users')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class UserController {
  constructor(
    private readonly usersService: UsersService,
    private readonly auditService: AuditService
  ) {}

  @Get()
  @ApiOperation({
    summary: 'List users and their roles/permissions within the active organization',
  })
  async listUsers(@CurrentUser() user: AuthenticatedUser): Promise<readonly OrgUserResponseDTO[]> {
    return this.usersService.listUsers(user.organizationId);
  }

  @Get('audit-logs')
  @RequirePermission('settings:write')
  @ApiOperation({ summary: 'List RBAC permission check audit logs for the active organization' })
  async listAuditLogs(
    @CurrentUser() user: AuthenticatedUser
  ): Promise<readonly AuditLogResponseDTO[]> {
    return this.auditService.listAuditLogs(user.organizationId);
  }

  @Get('audit-logs/export')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('settings:write')
  @ApiOperation({
    summary: 'Export a bounded, redacted audit evidence bundle with an integrity checksum',
  })
  async exportAuditEvidence(
    @CurrentUser() user: AuthenticatedUser
  ): ReturnType<AuditService['exportEvidence']> {
    return this.auditService.exportEvidence(user);
  }

  @Get(':id/roles')
  @ApiOperation({ summary: 'Get assigned roles for a user within the active organization' })
  async getUserRoles(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<UserRolesResponseDTO> {
    return this.usersService.getUserRoles(user.organizationId, id);
  }

  @Patch(':id/roles')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings:write')
  @ApiOperation({ summary: 'Assign one or more RBAC roles to a user within the organization' })
  async patchUserRoles(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(AssignUserRolesRequest)) body: AssignUserRolesRequestDTO
  ): Promise<UserRolesResponseDTO> {
    return this.usersService.assignUserRoles(user, id, body.roles);
  }

  @Put(':id/roles')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings:write')
  @ApiOperation({ summary: 'Replace assigned RBAC roles for a user within the organization' })
  async putUserRoles(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(AssignUserRolesRequest)) body: AssignUserRolesRequestDTO
  ): Promise<UserRolesResponseDTO> {
    return this.usersService.assignUserRoles(user, id, body.roles);
  }

  @Get(':id/permissions')
  @ApiOperation({ summary: 'Resolve effective permissions for a user within the organization' })
  async getUserPermissions(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<UserPermissionsResponseDTO> {
    return this.usersService.getUserPermissions(user.organizationId, id);
  }
}
