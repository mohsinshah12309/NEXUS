import { Module } from '@nestjs/common';

import { AgentsModule } from '../agents/agents.module';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';

import { ExecutionsController } from './executions.controller';

@Module({
  imports: [AuthModule, UsersModule, AgentsModule],
  controllers: [ExecutionsController],
})
export class ExecutionsModule {}
