import { Module } from '@nestjs/common';

import { AgentsModule } from '../agents/agents.module';
import { AuthModule } from '../auth/auth.module';
import { TemporalModule } from '../temporal/temporal.module';
import { UsersModule } from '../users/users.module';
import { WorkflowsModule } from '../workflows/workflows.module';

import { ExecutionsController } from './executions.controller';

@Module({
  imports: [AuthModule, UsersModule, AgentsModule, WorkflowsModule, TemporalModule],
  controllers: [ExecutionsController],
})
export class ExecutionsModule {}
