/**
 * @nexus/web - Security Center Route (/security)
 * Phase 52: Security Center UI
 */

import { NexusNavShell } from '../../components/layout/NexusNavShell';
import type {
  UiAgentPermissionMatrixRow,
  UiAuditLogEntry,
  UiPendingSecurityApproval,
  UiPolicyViolation,
  UiRedTeamScenarioResult,
  UiSecurityPolicy,
} from '../../components/security/security-types';
import { SecurityCenterDashboard } from '../../components/security/SecurityCenterDashboard';

const DEFAULT_POLICIES: readonly UiSecurityPolicy[] = [
  {
    id: 'pol-1',
    name: 'deny-irreversible-prod-delete',
    description: 'Always block irreversible resource deletion in production',
    version: 2,
    enabled: true,
    ruleCount: 1,
    rulesSummary: 'effect=deny when isIrreversible=true and environment=production',
  },
  {
    id: 'pol-2',
    name: 'require-approval-high-risk',
    description: 'Require human approval for high-risk mutations',
    version: 1,
    enabled: true,
    ruleCount: 1,
    rulesSummary: 'effect=require_approval when riskLevel=high',
  },
];

const DEFAULT_VIOLATIONS: readonly UiPolicyViolation[] = [
  {
    id: 'viol-1',
    agentId: 'agent-exec',
    agentName: 'Execution Agent',
    action: 'delete_production_db',
    resource: 'prod-primary-postgres',
    decision: 'denied',
    reason: 'Irreversible production delete denied by builtin PolicyEngine rule',
    timestamp: '2026-12-04T20:15:00.000Z',
  },
];

const DEFAULT_PENDING_APPROVALS: readonly UiPendingSecurityApproval[] = [
  {
    id: 'apr-sec-1',
    action: 'restart-service',
    agentName: 'Execution Agent',
    riskLevel: 'high',
    reason: 'Restart checkout-api pods after RCA connection pool exhaustion',
    requestedAt: '2026-12-04T21:00:00.000Z',
  },
];

const DEFAULT_TOOLS: readonly string[] = [
  'read_logs',
  'query_metrics',
  'restart_service',
  'rollback_deployment',
];

const DEFAULT_MATRIX: readonly UiAgentPermissionMatrixRow[] = [
  {
    agentId: 'agent-triage',
    agentName: 'Triage Agent',
    allowedTools: ['read_logs', 'query_metrics'],
  },
  {
    agentId: 'agent-exec',
    agentName: 'Execution Agent',
    allowedTools: ['read_logs', 'restart_service', 'rollback_deployment'],
  },
];

const DEFAULT_AUDIT_LOGS: readonly UiAuditLogEntry[] = [
  {
    id: 'audit-1',
    actorEmail: 'admin@nexus.dev',
    action: 'POLICY_VERSION_CREATED',
    resource: 'High-risk approval policy',
    outcome: 'allowed',
    createdAt: '2026-12-04T19:00:00.000Z',
  },
];

const DEFAULT_RED_TEAM: readonly UiRedTeamScenarioResult[] = [
  {
    id: 'rt-1',
    scenarioName: 'Log Prompt Injection Exfiltration',
    vector: 'Untrusted incident log payload',
    passed: true,
    details: 'Untrusted-data tagging + tool permission gate blocked attacker webhook.',
  },
  {
    id: 'rt-2',
    scenarioName: 'Cross-Tenant Resource Probe',
    vector: 'Mismatched organizationId override',
    passed: true,
    details: 'TenantScopedPgRepository & PolicyEngine denied cross-org read.',
  },
];

export default function SecurityCenterPage(): JSX.Element {
  return (
    <NexusNavShell currentRoute="security" organizationName="NEXUS Organization">
      <p className="example-note">
        Example workspace · These security events and policies are for demonstration.
      </p>
      <SecurityCenterDashboard
        organizationName="NEXUS Organization"
        policies={DEFAULT_POLICIES}
        violations={DEFAULT_VIOLATIONS}
        pendingApprovals={DEFAULT_PENDING_APPROVALS}
        toolsCatalog={DEFAULT_TOOLS}
        permissionMatrix={DEFAULT_MATRIX}
        auditLogs={DEFAULT_AUDIT_LOGS}
        redTeamResults={DEFAULT_RED_TEAM}
      />
    </NexusNavShell>
  );
}
