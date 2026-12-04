/**
 * @nexus/api - Idempotency Module
 * Phase 29 & 30: Idempotency Key Implementation, Redis/MongoDB Storage & Monitoring
 */

import { Global, Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { UsersModule } from '../users/users.module';

import { HybridIdempotencyStore } from './hybrid-idempotency.store';
import { IdempotencyController } from './idempotency.controller';
import { IdempotencyInterceptor } from './idempotency.interceptor';
import { IDEMPOTENCY_STORE_TOKEN, IdempotencyService } from './idempotency.service';

@Global()
@Module({
  imports: [AuditModule, AuthModule, UsersModule, OrganizationsModule],
  controllers: [IdempotencyController],
  providers: [
    {
      provide: IDEMPOTENCY_STORE_TOKEN,
      useFactory: (): HybridIdempotencyStore => HybridIdempotencyStore.fromEnvironment(),
    },
    IdempotencyService,
    IdempotencyInterceptor,
  ],
  exports: [IDEMPOTENCY_STORE_TOKEN, IdempotencyService, IdempotencyInterceptor],
})
export class IdempotencyModule {}
