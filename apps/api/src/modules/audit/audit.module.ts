/**
 * @nexus/api - Audit Module
 * Phase 12: Provides RBAC & security audit persistence across API modules
 */

import { Global, Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';

import { AuditService } from './audit.service';
import { AuditStore } from './audit.store';
import { PostgresAuditStore } from './postgres-audit.store';

@Global()
@Module({
  imports: [DatabaseModule],
  providers: [
    PostgresAuditStore,
    {
      provide: AuditStore,
      useExisting: PostgresAuditStore,
    },
    AuditService,
  ],
  exports: [AuditService, AuditStore],
})
export class AuditModule {}
