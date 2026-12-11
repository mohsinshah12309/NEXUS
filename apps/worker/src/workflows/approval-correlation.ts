export interface ApprovalBinding {
  readonly organizationId: string;
  readonly executionId: string;
  readonly planId: string;
  readonly planVersion: string;
}

// Pure workflow-safe validation; Temporal supplies deterministic workflow time.
export function isApprovalForPlan(
  payload: unknown,
  binding: ApprovalBinding,
  now: number
): boolean {
  if (payload === null || typeof payload !== 'object') return false;
  const value = payload as Record<string, unknown>;
  for (const field of ['organizationId', 'executionId', 'planId', 'planVersion'] as const) {
    if (value[field] !== binding[field]) return false;
  }
  for (const field of ['approvalId', 'decidedBy', 'decidedAt', 'expiresAt']) {
    if (typeof value[field] !== 'string' || value[field].trim().length === 0) return false;
  }
  if (!['approve', 'reject', 'expired'].includes(String(value['decision']))) return false;
  const decidedAt = Date.parse(String(value['decidedAt']));
  const expiresAt = Date.parse(String(value['expiresAt']));
  const planCreatedAt = Date.parse(binding.planVersion);
  return (
    Number.isFinite(now) &&
    Number.isFinite(decidedAt) &&
    Number.isFinite(expiresAt) &&
    Number.isFinite(planCreatedAt) &&
    decidedAt >= planCreatedAt &&
    decidedAt <= now &&
    expiresAt > now &&
    expiresAt > decidedAt &&
    expiresAt - decidedAt <= 86_400_000
  );
}
