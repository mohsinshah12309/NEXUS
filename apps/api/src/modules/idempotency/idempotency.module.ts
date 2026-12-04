/**
 * @nexus/api - Idempotency Module
 * Phase 29: Idempotency Key Implementation
 */

import { Global, Module } from '@nestjs/common';

import { InMemoryIdempotencyStore } from '@nexus/shared';

import { AuditModule } from '../audit/audit.module';

import { IdempotencyInterceptor } from './idempotency.interceptor';
import { IDEMPOTENCY_STORE_TOKEN, IdempotencyService } from './idempotency.service';

@Global()
@Module({
  imports: [AuditModule],
  providers: [
    {
      provide: IDEMPOTENCY_STORE_TOKEN,
      useFactory: (): InMemoryIdempotencyStore => new InMemoryIdempotencyStore(),
    },
    IdempotencyService,
    IdempotencyInterceptor,
  ],
  exports: [IDEMPOTENCY_STORE_TOKEN, IdempotencyService, IdempotencyInterceptor],
})
export class IdempotencyModule {}
