/**
 * @nexus/api - Policies Module
 * Phase 28: Policy Engine (Policy-as-Code)
 */

import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';

import { PoliciesController } from './policies.controller';
import { PoliciesService } from './policies.service';
import { PoliciesStore } from './policies.store';
import { PostgresPoliciesStore } from './postgres-policies.store';

@Module({
  imports: [DatabaseModule, AuthModule, UsersModule, AuditModule],
  controllers: [PoliciesController],
  providers: [
    PostgresPoliciesStore,
    {
      provide: PoliciesStore,
      useExisting: PostgresPoliciesStore,
    },
    PoliciesService,
  ],
  exports: [PoliciesService, PoliciesStore],
})
export class PoliciesModule {}
