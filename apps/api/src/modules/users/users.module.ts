/**
 * @nexus/api - Users & RBAC Module
 * Phase 12: Role-based access control, multi-role assignment, and permission guards
 */

import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';

import { PermissionsGuard } from './guards/permissions.guard';
import { KnowledgeController } from './knowledge.controller';
import { PostgresUsersStore } from './postgres-users.store';
import { UserController } from './users.controller';
import { UsersService } from './users.service';
import { UsersStore } from './users.store';

@Module({
  imports: [DatabaseModule, AuthModule, AuditModule],
  controllers: [UserController, KnowledgeController],
  providers: [
    PostgresUsersStore,
    {
      provide: UsersStore,
      useExisting: PostgresUsersStore,
    },
    UsersService,
    PermissionsGuard,
  ],
  exports: [UsersService, UsersStore, PermissionsGuard],
})
export class UsersModule {}
