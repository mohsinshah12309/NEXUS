/**
 * @nexus/api - Approvals Module
 * Phase 25: Human Approval Workflow
 */

import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';
import { AgentsModule } from '../agents/agents.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { TemporalModule } from '../temporal/temporal.module';
import { UsersModule } from '../users/users.module';

import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';
import { ApprovalNotifier, ApprovalsStore, StubApprovalNotifier } from './approvals.store';
import { PostgresApprovalsStore } from './postgres-approvals.store';

@Module({
  imports: [DatabaseModule, AuthModule, UsersModule, AgentsModule, AuditModule, TemporalModule],
  controllers: [ApprovalsController],
  providers: [
    PostgresApprovalsStore,
    {
      provide: ApprovalsStore,
      useExisting: PostgresApprovalsStore,
    },
    StubApprovalNotifier,
    {
      provide: ApprovalNotifier,
      useExisting: StubApprovalNotifier,
    },
    ApprovalsService,
  ],
  exports: [ApprovalsService, ApprovalsStore, ApprovalNotifier],
})
export class ApprovalsModule {}
