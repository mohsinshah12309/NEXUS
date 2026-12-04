/**
 * @nexus/api - Tools Module
 * Phase 15: Tool Registry & Schema API
 */

import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';

import { PostgresToolsStore } from './postgres-tools.store';
import { ToolsController } from './tools.controller';
import { ToolsService } from './tools.service';
import { ToolsStore } from './tools.store';

@Module({
  imports: [DatabaseModule, AuthModule, UsersModule],
  controllers: [ToolsController],
  providers: [
    PostgresToolsStore,
    {
      provide: ToolsStore,
      useExisting: PostgresToolsStore,
    },
    ToolsService,
  ],
  exports: [ToolsService, ToolsStore],
})
export class ToolsModule {}
