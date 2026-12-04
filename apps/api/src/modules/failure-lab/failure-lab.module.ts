/**
 * @nexus/api - Failure Lab Module
 * Phase 54: Chaos injection engine and safety guard module
 */

import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';

import { FailureLabController } from './failure-lab.controller';
import { FailureLabService } from './failure-lab.service';
import { FailureLabStore } from './failure-lab.store';
import { PostgresFailureLabStore } from './postgres-failure-lab.store';

@Module({
  imports: [DatabaseModule, AuthModule, UsersModule, AuditModule],
  controllers: [FailureLabController],
  providers: [
    PostgresFailureLabStore,
    {
      provide: FailureLabStore,
      useExisting: PostgresFailureLabStore,
    },
    FailureLabService,
  ],
  exports: [FailureLabService, FailureLabStore],
})
export class FailureLabModule {}
