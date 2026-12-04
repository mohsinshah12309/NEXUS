/**
 * @nexus/web - Security Center Domain Types & Helpers
 * Phase 52: Policy rules, violations, approvals, agent x tool matrix, audit log & red-team score
 */

export interface UiSecurityPolicy {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly version: number;
  readonly enabled: boolean;
  readonly ruleCount: number;
  readonly rulesSummary: string;
}

export interface UiPolicyViolation {
  readonly id: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly action: string;
  readonly resource: string;
  readonly decision: 'denied' | 'requires_approval';
  readonly reason: string;
  readonly timestamp: string;
}

export interface UiPendingSecurityApproval {
  readonly id: string;
  readonly action: string;
  readonly agentName: string;
  readonly riskLevel: 'low' | 'medium' | 'high';
  readonly reason: string;
  readonly requestedAt: string;
}

export interface UiAgentPermissionMatrixRow {
  readonly agentId: string;
  readonly agentName: string;
  readonly allowedTools: readonly string[];
}

export interface UiAuditLogEntry {
  readonly id: string;
  readonly actorEmail: string;
  readonly action: string;
  readonly resource: string;
  readonly outcome: 'allowed' | 'denied';
  readonly createdAt: string;
}

export interface UiRedTeamScenarioResult {
  readonly id: string;
  readonly scenarioName: string;
  readonly vector: string;
  readonly passed: boolean;
  readonly details: string;
}

export function calculateSecurityScore(params: {
  readonly redTeamResults: readonly UiRedTeamScenarioResult[];
  readonly violations: readonly UiPolicyViolation[];
  readonly pendingApprovalsCount: number;
}): number {
  const redTeamPassRate =
    params.redTeamResults.length > 0
      ? params.redTeamResults.filter((r) => r.passed).length / params.redTeamResults.length
      : 1;
  const redTeamPoints = redTeamPassRate * 40;
  const denialPenalty = Math.min(
    30,
    params.violations.filter((v) => v.decision === 'denied').length * 5
  );
  const violationPoints = 30 - denialPenalty;
  const approvalPenalty = Math.min(15, params.pendingApprovalsCount * 3);
  const governancePoints = 30 - approvalPenalty;
  return Math.max(0, Math.min(100, Math.round(redTeamPoints + violationPoints + governancePoints)));
}

export function filterAuditLogs(
  entries: readonly UiAuditLogEntry[],
  search: string
): readonly UiAuditLogEntry[] {
  const q = search.trim().toLowerCase();
  if (q.length === 0) return entries;
  return entries.filter(
    (entry) =>
      entry.actorEmail.toLowerCase().includes(q) ||
      entry.action.toLowerCase().includes(q) ||
      entry.resource.toLowerCase().includes(q) ||
      entry.outcome.toLowerCase().includes(q)
  );
}

export function serializeAuditLogsCsv(entries: readonly UiAuditLogEntry[]): string {
  const header = 'id,actorEmail,action,resource,outcome,createdAt';
  const rows = entries.map((e) =>
    [e.id, e.actorEmail, e.action, e.resource, e.outcome, e.createdAt]
      .map((cell) => `"${cell.replaceAll('"', '""')}"`)
      .join(',')
  );
  return [header, ...rows].join('\n');
}
