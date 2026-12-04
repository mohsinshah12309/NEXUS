/**
 * @nexus/api - Agents Module
 * Phase 12 & Phase 13: Agent identity, least-privilege tool permissions, short-lived credentials
 */

import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';

import { AgentsController } from './agents.controller';
import { AgentsService } from './agents.service';
import { AgentsStore } from './agents.store';
import { ActorAuthGuard } from './guards/actor-auth.guard';
import { PostgresAgentsStore } from './postgres-agents.store';

@Module({
  imports: [DatabaseModule, AuthModule, UsersModule, AuditModule, JwtModule.register({})],
  controllers: [AgentsController],
  providers: [
    PostgresAgentsStore,
    {
      provide: AgentsStore,
      useExisting: PostgresAgentsStore,
    },
    AgentsService,
    ActorAuthGuard,
  ],
  exports: [AgentsService, AgentsStore, ActorAuthGuard],
})
export class AgentsModule {}
