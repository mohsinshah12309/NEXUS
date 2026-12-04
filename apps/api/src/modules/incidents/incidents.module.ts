/**
 * @nexus/api - Incidents Module
 * Phase 20: Incident Intake API
 */

import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';
import { AgentsModule } from '../agents/agents.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { TemporalModule } from '../temporal/temporal.module';
import { UsersModule } from '../users/users.module';
import { WorkflowsModule } from '../workflows/workflows.module';

import { IncidentsController } from './incidents.controller';
import { IncidentsService } from './incidents.service';
import { IncidentsStore } from './incidents.store';
import { PostgresIncidentsStore } from './postgres-incidents.store';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    UsersModule,
    AgentsModule,
    AuditModule,
    OrganizationsModule,
    WorkflowsModule,
    TemporalModule,
  ],
  controllers: [IncidentsController, WebhooksController],
  providers: [
    PostgresIncidentsStore,
    {
      provide: IncidentsStore,
      useExisting: PostgresIncidentsStore,
    },
    IncidentsService,
  ],
  exports: [IncidentsService, IncidentsStore],
})
export class IncidentsModule {}
