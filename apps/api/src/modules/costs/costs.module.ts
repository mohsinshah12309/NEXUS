/**
 * @nexus/api - Costs NestJS Module
 * Phase 39: Cost Estimation & Projection Module
 */

import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';
import { AgentsModule } from '../agents/agents.module';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';

import { CostsController } from './costs.controller';
import { CostsService } from './costs.service';
import { CostsStore } from './costs.store';
import { PostgresCostsStore } from './postgres-costs.store';

@Module({
  imports: [DatabaseModule, AuthModule, UsersModule, AgentsModule],
  controllers: [CostsController],
  providers: [
    PostgresCostsStore,
    {
      provide: CostsStore,
      useExisting: PostgresCostsStore,
    },
    CostsService,
  ],
  exports: [CostsService, CostsStore],
})
export class CostsModule {}
