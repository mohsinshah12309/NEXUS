import { Body, Param, Controller, Get, Header, Post, UseGuards } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

import type { AuthenticatedUser } from '@nexus/shared';

import { ApiKeysService, type ApiKeyMetadata } from './api-keys.service';
import { CurrentUser } from './decorators/current-user.decorator';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

@Controller('auth/api-keys')
@UseGuards(JwtAuthGuard, ThrottlerGuard)
export class ApiKeysController {
  constructor(private readonly keys: ApiKeysService) {}
  @Post()
  @Header('Cache-Control', 'no-store')
  async issue(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() input: unknown
  ): Promise<{ key: string; metadata: ApiKeyMetadata }> {
    return this.keys.issue(actor, input);
  }
  @Post(':id/revoke')
  async revoke(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string
  ): Promise<{ revoked: boolean }> {
    return this.keys.revoke(actor, id);
  }
  @Post(':id/rotate')
  @Header('Cache-Control', 'no-store')
  async rotate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { overlapSeconds: number }
  ): Promise<{ key: string; metadata: ApiKeyMetadata }> {
    return this.keys.rotate(actor, id, body?.overlapSeconds);
  }
  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@CurrentUser() actor: AuthenticatedUser): Promise<ApiKeyMetadata[]> {
    return this.keys.list(actor);
  }
}
