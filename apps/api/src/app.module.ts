/**
 * @nexus/api - Root Application Module
 * Phase 8: NestJS API Project Initialization
 */

import { Module } from '@nestjs/common';

import { DatabaseModule } from './database/database.module';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { IncidentCanaryController } from './incident-canary.controller';
import { IncidentHealthController } from './incident-health.controller';
import { AgentsModule } from './modules/agents/agents.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { CostsModule } from './modules/costs/costs.module';
import { DlqModule } from './modules/dlq/dlq.module';
import { EvaluationsModule } from './modules/evaluations/evaluations.module';
import { ExecutionsModule } from './modules/executions/executions.module';
import { FailureLabModule } from './modules/failure-lab/failure-lab.module';
import { IdempotencyModule } from './modules/idempotency/idempotency.module';
import { IncidentsModule } from './modules/incidents/incidents.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { PoliciesModule } from './modules/policies/policies.module';
import { TemporalModule } from './modules/temporal/temporal.module';
import { ToolsModule } from './modules/tools/tools.module';
import { UsersModule } from './modules/users/users.module';
import { WorkflowsModule } from './modules/workflows/workflows.module';
import { RelayHealthService } from './relay-health.service';
import { SessionDashboard } from './session-dashboard';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    OrganizationsModule,
    UsersModule,
    AgentsModule,
    ToolsModule,
    WorkflowsModule,
    TemporalModule,
    IdempotencyModule,
    ExecutionsModule,
    CostsModule,
    DlqModule,
    IncidentsModule,
    ApprovalsModule,
    PoliciesModule,
    EvaluationsModule,
    FailureLabModule,
    AuditModule,
  ],
  controllers: [IncidentCanaryController, HealthController, IncidentHealthController],
  providers: [SessionDashboard, { provide: HealthService, useClass: RelayHealthService }],
})
export class AppModule {}
