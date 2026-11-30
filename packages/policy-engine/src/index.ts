/**
 * @nexus/policy-engine - Permissions & Approval Gates
 * Phase 2: Strict TypeScript Configuration
 */

export interface PolicyDecision {
  readonly allowed: boolean;
  readonly reason: string;
  readonly requiresApproval?: boolean;
}

export class PolicyEngine {
  evaluate(_action: string): PolicyDecision {
    return {
      allowed: false,
      reason: 'Policy not configured',
    };
  }
}
