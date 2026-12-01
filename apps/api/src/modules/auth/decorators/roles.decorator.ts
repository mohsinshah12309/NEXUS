/**
 * @nexus/api - Roles Metadata Decorator
 * Phase 10: Role-based route authorization metadata
 */

import { type CustomDecorator, SetMetadata } from '@nestjs/common';

import type { RoleName } from '@nexus/shared';

import { ROLES_METADATA_KEY } from '../auth.constants';

export const Roles = (...roles: readonly RoleName[]): CustomDecorator<string> =>
  SetMetadata(ROLES_METADATA_KEY, roles);
