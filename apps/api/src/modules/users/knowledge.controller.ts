import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';

import {
  AgentMemoryInputSchema,
  KnowledgeInputSchema,
  PostgresKnowledgeStore,
  type KnowledgeDocument,
  type AuthenticatedUser,
} from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { DatabaseService } from '../../database/database.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

import { RequirePermission } from './decorators/require-permission.decorator';
import { PermissionsGuard } from './guards/permissions.guard';
@Controller('knowledge')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class KnowledgeController {
  constructor(private readonly database: DatabaseService) {}
  private knowledge: PostgresKnowledgeStore | undefined;
  private store(): PostgresKnowledgeStore {
    this.knowledge ??= new PostgresKnowledgeStore(this.database.getClient().pool);
    return this.knowledge;
  }
  @Post('memory')
  @RequirePermission('settings:write')
  async remember(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(AgentMemoryInputSchema))
    input: z.infer<typeof AgentMemoryInputSchema>
  ): Promise<KnowledgeDocument> {
    try {
      return await this.store().remember(actor.organizationId, actor.userId, input);
    } catch (error) {
      if (error instanceof Error && error.message === 'Memory source execution unavailable')
        throw new NotFoundException('Memory source execution unavailable');
      throw error;
    }
  }
  @Delete('memory/expired')
  @RequirePermission('settings:write')
  async purgeExpired(@CurrentUser() actor: AuthenticatedUser): Promise<{ deleted: number }> {
    return { deleted: await this.store().purgeExpired(actor.organizationId) };
  }
  @Post()
  @RequirePermission('settings:write')
  async ingest(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(KnowledgeInputSchema)) input: z.infer<typeof KnowledgeInputSchema>
  ): Promise<KnowledgeDocument> {
    try {
      return await this.store().ingest(actor.organizationId, input);
    } catch (error) {
      if (error instanceof Error && error.message === 'Knowledge version conflict')
        throw new ConflictException('Knowledge version conflict');
      throw error;
    }
  }
  @Get(':id')
  @RequirePermission('settings:write')
  async get(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string
  ): Promise<KnowledgeDocument> {
    const result = await this.store().get(actor.organizationId, id);
    if (result === undefined) throw new NotFoundException();
    return result;
  }
  @Delete(':id')
  @RequirePermission('settings:write')
  async delete(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Query('version', new ZodValidationPipe(z.coerce.number().int().min(1))) version: number
  ): Promise<{ deleted: true }> {
    try {
      await this.store().delete(actor.organizationId, id, version);
      return { deleted: true };
    } catch (error) {
      if (error instanceof Error && error.message === 'Knowledge version conflict')
        throw new ConflictException('Knowledge version conflict');
      throw error;
    }
  }
}
