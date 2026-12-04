/**
 * @nexus/api - Dead Letter Queue Module
 * Phase 35: Dead Letter Queue for Failed Executions
 */

import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';

import { DlqController } from './dlq.controller';
import { DLQ_ALERT_NOTIFIER_TOKEN, DlqService, StubDlqAlertNotifier } from './dlq.service';
import { DlqStore } from './dlq.store';
import { PostgresDlqStore } from './postgres-dlq.store';

@Module({
  imports: [DatabaseModule, AuditModule, AuthModule, UsersModule],
  controllers: [DlqController],
  providers: [
    PostgresDlqStore,
    {
      provide: DlqStore,
      useExisting: PostgresDlqStore,
    },
    StubDlqAlertNotifier,
    {
      provide: DLQ_ALERT_NOTIFIER_TOKEN,
      useExisting: StubDlqAlertNotifier,
    },
    DlqService,
  ],
  exports: [DlqService, DlqStore],
})
export class DlqModule {}
