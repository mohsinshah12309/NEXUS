/**
 * @nexus/api - Tool Registry Controller
 * Phase 15: Tool registration (admin only), discovery, schema inspection, and dry-run testing
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  CreateToolRequest,
  type CreateToolRequestDTO,
  ListToolsQuery,
  type ListToolsQueryDTO,
  TestToolRequest,
  type TestToolRequestDTO,
  type ToolResponseDTO,
  type ToolTestResponseDTO,
} from '@nexus/contracts';
import type { AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { ToolsService } from './tools.service';

@ApiTags('tools')
@ApiBearerAuth()
@ApiHeader({
  name: 'X-Org-Id',
  required: false,
  description: 'Optional active tenant organization ID override',
})
@Controller('tools')
export class ToolsController {
  constructor(private readonly toolsService: ToolsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, PermissionsGuard, RolesGuard)
  @Roles('admin')
  @RequirePermission('agents:write')
  @ApiOperation({ summary: 'Register a new organization tool with JSON schemas (admin only)' })
  async registerTool(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateToolRequest)) body: CreateToolRequestDTO
  ): Promise<ToolResponseDTO> {
    return this.toolsService.registerTool(user, body);
  }

  @Get()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({ summary: 'List built-in and organization tools with risk levels and categories' })
  async listTools(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(ListToolsQuery)) query: ListToolsQueryDTO
  ): Promise<readonly ToolResponseDTO[]> {
    return this.toolsService.listTools(user.organizationId, query);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:read')
  @ApiOperation({ summary: 'Get full tool schemas, risk policy metadata, and examples' })
  async getTool(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string
  ): Promise<ToolResponseDTO> {
    return this.toolsService.getTool(user.organizationId, id);
  }

  @Post(':id/test')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('agents:write')
  @ApiOperation({
    summary:
      'Dry-run test a tool, validating input against inputSchema and output against outputSchema',
  })
  async testTool(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(TestToolRequest)) body: TestToolRequestDTO
  ): Promise<ToolTestResponseDTO> {
    return this.toolsService.testTool(user, id, body);
  }
}
