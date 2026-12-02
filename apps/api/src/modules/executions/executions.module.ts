import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';

import { ExecutionsController } from './executions.controller';

@Module({
  imports: [AuthModule, UsersModule],
  controllers: [ExecutionsController],
})
export class ExecutionsModule {}
