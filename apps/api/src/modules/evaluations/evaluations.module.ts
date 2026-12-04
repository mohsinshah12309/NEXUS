/**
 * @nexus/api - Evaluations NestJS Module
 * Phase 41: Offline Evaluation Framework Module
 */

import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';

import { EvaluationsController } from './evaluations.controller';
import { EvaluationsService } from './evaluations.service';
import { EvaluationsStore } from './evaluations.store';
import { PostgresEvaluationsStore } from './postgres-evaluations.store';

@Module({
  imports: [DatabaseModule, AuthModule, UsersModule],
  controllers: [EvaluationsController],
  providers: [
    PostgresEvaluationsStore,
    {
      provide: EvaluationsStore,
      useExisting: PostgresEvaluationsStore,
    },
    EvaluationsService,
  ],
  exports: [EvaluationsService, EvaluationsStore],
})
export class EvaluationsModule {}
