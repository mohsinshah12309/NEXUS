/**
 * @nexus/api - Temporal Module
 * Phase 18: Provides Temporal Client integration for durable workflow execution
 */

import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';

import { TemporalService } from './temporal.service';

@Module({
  imports: [DatabaseModule],
  providers: [TemporalService],
  exports: [TemporalService],
})
export class TemporalModule {}
