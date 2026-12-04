/**
 * @nexus/api - Workflows Module
 * Phase 16: Workflow Definition Model
 */

import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';
import { AgentsModule } from '../agents/agents.module';
import { AuthModule } from '../auth/auth.module';
import { ToolsModule } from '../tools/tools.module';
import { UsersModule } from '../users/users.module';

import { PostgresWorkflowsStore } from './postgres-workflows.store';
import { WorkflowsController } from './workflows.controller';
import { WorkflowsService } from './workflows.service';
import { WorkflowsStore } from './workflows.store';

@Module({
  imports: [DatabaseModule, AuthModule, UsersModule, AgentsModule, ToolsModule],
  controllers: [WorkflowsController],
  providers: [
    PostgresWorkflowsStore,
    {
      provide: WorkflowsStore,
      useExisting: PostgresWorkflowsStore,
    },
    WorkflowsService,
  ],
  exports: [WorkflowsService, WorkflowsStore],
})
export class WorkflowsModule {}
