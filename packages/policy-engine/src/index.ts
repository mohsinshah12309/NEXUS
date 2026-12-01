/**
 * @nexus/policy-engine - Permissions & Approval Gates
 * Phase 6: Integrated with @nexus/shared domain types
 */

import type { ActionRequest, PolicyDecision } from '@nexus/shared';

export type { ActionRequest, PolicyDecision };

export class PolicyEngine {
  evaluate(_request: ActionRequest | string): PolicyDecision {
    return {
      allowed: false,
      reason: 'Policy not configured',
    };
  }
}
