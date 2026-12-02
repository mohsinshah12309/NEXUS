import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';

import { AgentsController } from './agents.controller';

@Module({
  imports: [AuthModule, UsersModule],
  controllers: [AgentsController],
})
export class AgentsModule {}
