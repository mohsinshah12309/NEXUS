/**
 * @nexus/api - Organizations Module
 * Phase 11: Multi-tenant organization management, tenant isolation guard, and scoped persistence
 */

import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';
import { AuthModule } from '../auth/auth.module';

import { TenantGuard } from './guards/tenant.guard';
import { OrganizationsController } from './organizations.controller';
import { OrganizationsService } from './organizations.service';
import { OrganizationsStore } from './organizations.store';
import { PostgresOrganizationsStore } from './postgres-organizations.store';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [OrganizationsController],
  providers: [
    PostgresOrganizationsStore,
    {
      provide: OrganizationsStore,
      useExisting: PostgresOrganizationsStore,
    },
    OrganizationsService,
    TenantGuard,
  ],
  exports: [OrganizationsService, OrganizationsStore, TenantGuard],
})
export class OrganizationsModule {}
