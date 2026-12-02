/**
 * @nexus/api - RequirePermission Decorator
 * Phase 12: Marks route handlers or controllers with required RBAC permissions
 */

import { type CustomDecorator, SetMetadata } from '@nestjs/common';

import type { Permission } from '@nexus/shared';

import { PERMISSIONS_METADATA_KEY } from '../rbac.constants';

export const RequirePermission = (...permissions: readonly Permission[]): CustomDecorator<string> =>
  SetMetadata(PERMISSIONS_METADATA_KEY, permissions);
