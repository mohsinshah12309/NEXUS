import {
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';

import type { ReviewedFeedbackSchema } from '@nexus/evaluations';
import type { AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { DatabaseService } from '../../database/database.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';

import { FeedbackInputSchema, PostgresFeedbackStore } from './feedback.store';
const ReviewSchema = z.object({ decision: z.enum(['approved', 'rejected']) }).strict();
@Controller('evaluations/feedback')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class FeedbackController {
  private feedback: PostgresFeedbackStore | undefined;
  constructor(private readonly database: DatabaseService) {}
  private store(): PostgresFeedbackStore {
    this.feedback ??= new PostgresFeedbackStore(this.database.getClient().pool);
    return this.feedback;
  }
  @Post()
  @RequirePermission('agents:write')
  async submit(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(FeedbackInputSchema)) input: z.infer<typeof FeedbackInputSchema>
  ): Promise<{ id: string; status: 'pending' }> {
    try {
      return await this.store().submit(actor, input);
    } catch (error) {
      if (error instanceof Error && error.message === 'Feedback execution unavailable')
        throw new NotFoundException('Feedback execution unavailable');
      throw error;
    }
  }
  @Get()
  @RequirePermission('agents:write')
  async list(@CurrentUser() actor: AuthenticatedUser): Promise<readonly Record<string, unknown>[]> {
    return this.store().list(actor.organizationId);
  }
  @Post(':id/review')
  @RequirePermission('settings:write')
  async review(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ReviewSchema)) input: z.infer<typeof ReviewSchema>
  ): Promise<{ reviewed: true }> {
    try {
      await this.store().review(actor, id, input.decision);
      return { reviewed: true };
    } catch (error) {
      if (error instanceof Error && error.message === 'Feedback review conflict')
        throw new ConflictException('Feedback review conflict');
      throw error;
    }
  }
  @Get('fixtures')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('settings:write')
  async export(
    @CurrentUser() actor: AuthenticatedUser
  ): Promise<z.infer<typeof ReviewedFeedbackSchema>> {
    return this.store().export(actor.organizationId);
  }
}
