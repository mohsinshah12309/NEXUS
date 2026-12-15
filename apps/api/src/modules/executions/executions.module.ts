import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';
import { AgentsModule } from '../agents/agents.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { CostsModule } from '../costs/costs.module';
import { DlqModule } from '../dlq/dlq.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { TemporalModule } from '../temporal/temporal.module';
import { UsersModule } from '../users/users.module';
import { WorkflowsModule } from '../workflows/workflows.module';

import { A2AController } from './a2a.controller';
import { CheckpointResumeService } from './checkpoint-resume.service';
import { EventStateController } from './event-state.controller';
import { ExecutionsController } from './executions.controller';
import { ExecutionsService } from './executions.service';
import { ExecutionsStore } from './executions.store';
import { OrgRateLimitGuard } from './org-rate-limit.guard';
import { PostgresExecutionsStore } from './postgres-executions.store';
import { ReplayService } from './replay.service';
import { SharedRateLimitGuard } from './shared-rate-limit.guard';
import { SloController } from './slo.controller';
import { SloInterceptor } from './slo.interceptor';

@Module({
  imports: [
    DatabaseModule,
    AuditModule,
    AuthModule,
    UsersModule,
    AgentsModule,
    WorkflowsModule,
    TemporalModule,
    OrganizationsModule,
    CostsModule,
    DlqModule,
  ],
  controllers: [ExecutionsController, A2AController, EventStateController, SloController],
  providers: [
    SloInterceptor,
    PostgresExecutionsStore,
    {
      provide: ExecutionsStore,
      useExisting: PostgresExecutionsStore,
    },
    ExecutionsService,
    ReplayService,
    CheckpointResumeService,
    OrgRateLimitGuard,
    SharedRateLimitGuard,
  ],
  exports: [
    ExecutionsService,
    ExecutionsStore,
    ReplayService,
    CheckpointResumeService,
    OrgRateLimitGuard,
    SharedRateLimitGuard,
  ],
})
export class ExecutionsModule {}
