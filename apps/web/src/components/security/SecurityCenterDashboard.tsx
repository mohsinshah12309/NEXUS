'use client';

/**
 * @nexus/web - Security Center UI Console
 * Phase 52: Policies toggle/edit, violations, approvals actions, agent x tool matrix,
 * filterable/exportable audit log, red-team scenarios & composite security score
 */

import { useState } from 'react';

import { readTargetValue } from '../ui/form-helpers';
import { NexusBadge, NexusButton, NexusCard } from '../ui/primitives';

import {
  type UiAgentPermissionMatrixRow,
  type UiAuditLogEntry,
  type UiPendingSecurityApproval,
  type UiPolicyViolation,
  type UiRedTeamScenarioResult,
  type UiSecurityPolicy,
  calculateSecurityScore,
  filterAuditLogs,
  serializeAuditLogsCsv,
} from './security-types';

export interface SecurityCenterDashboardProps {
  readonly organizationName: string;
  readonly policies: readonly UiSecurityPolicy[];
  readonly violations: readonly UiPolicyViolation[];
  readonly pendingApprovals: readonly UiPendingSecurityApproval[];
  readonly toolsCatalog: readonly string[];
  readonly permissionMatrix: readonly UiAgentPermissionMatrixRow[];
  readonly auditLogs: readonly UiAuditLogEntry[];
  readonly redTeamResults: readonly UiRedTeamScenarioResult[];
  readonly onTogglePolicy?: ((policyId: string, enabled: boolean) => void) | undefined;
  readonly onUpdatePolicyRules?: ((policyId: string, nextSummary: string) => void) | undefined;
  readonly onApprovalDecision?:
    ((approvalId: string, decision: 'approve' | 'reject') => void) | undefined;
  readonly onExportAudit?: ((format: 'csv' | 'json', payload: string) => void) | undefined;
}

export function SecurityCenterDashboard({
  organizationName,
  policies: initialPolicies,
  violations,
  pendingApprovals,
  toolsCatalog,
  permissionMatrix,
  auditLogs,
  redTeamResults,
  onTogglePolicy,
  onUpdatePolicyRules,
  onApprovalDecision,
  onExportAudit,
}: SecurityCenterDashboardProps): JSX.Element {
  const [policies, setPolicies] = useState<readonly UiSecurityPolicy[]>(initialPolicies);
  const [editingPolicyId, setEditingPolicyId] = useState<string | null>(null);
  const [draftRuleText, setDraftRuleText] = useState('');
  const [auditSearch, setAuditSearch] = useState('');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const securityScore = calculateSecurityScore({
    redTeamResults,
    violations,
    pendingApprovalsCount: pendingApprovals.length,
  });
  const filteredLogs = filterAuditLogs(auditLogs, auditSearch);
  const redTeamPassCount = redTeamResults.filter((r) => r.passed).length;

  return (
    <section aria-label="NEXUS Security Center" style={{ display: 'grid', gap: '1.25rem' }}>
      <header
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '1rem',
        }}
      >
        <div>
          <h1>Security &amp; Governance Center — {organizationName}</h1>
          <p style={{ color: '#94a3b8' }}>
            Policy-as-Code enforcement, least-privilege permissions matrix, red-team defenses &amp;
            immutable audit trail.
          </p>
        </div>

        <NexusCard title="Security Score">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <strong style={{ fontSize: '1.75rem' }}>{securityScore}/100</strong>
            <NexusBadge variant={securityScore >= 85 ? 'success' : 'warning'}>
              Red-Team {redTeamPassCount}/{redTeamResults.length} · Violations {violations.length}
            </NexusBadge>
          </div>
        </NexusCard>
      </header>

      {statusNotice !== null ? (
        <div role="status" aria-live="polite" style={{ color: '#6ee7b7' }}>
          {statusNotice}
        </div>
      ) : null}

      {/* Policy List (view, enable/disable, edit rules) */}
      <NexusCard title={`Policy-as-Code Rules (${policies.length})`}>
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="security-policies-caption"
          className="nexus-table-region nexus-responsive-table"
        >
          <table>
            <caption id="security-policies-caption">
              Active organization policies with enable/disable and rule edit controls
            </caption>
            <thead>
              <tr>
                <th scope="col">Policy</th>
                <th scope="col">Version</th>
                <th scope="col">Status</th>
                <th scope="col">Rules</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {policies.map((pol) => (
                <tr key={pol.id}>
                  <th scope="row">
                    {pol.name} — {pol.description}
                  </th>
                  <td data-label="Version">v{pol.version}</td>
                  <td data-label="Status">
                    <NexusBadge variant={pol.enabled ? 'success' : 'neutral'}>
                      {pol.enabled ? 'Enabled' : 'Disabled'}
                    </NexusBadge>
                  </td>
                  <td data-label="Rules">{pol.rulesSummary}</td>
                  <td data-label="Actions">
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                      <NexusButton
                        type="button"
                        onClick={(): void => {
                          const nextEnabled = !pol.enabled;
                          setPolicies((prev) =>
                            prev.map((item) =>
                              item.id === pol.id ? { ...item, enabled: nextEnabled } : item
                            )
                          );
                          onTogglePolicy?.(pol.id, nextEnabled);
                          setStatusNotice(
                            `Policy "${pol.name}" ${nextEnabled ? 'enabled' : 'disabled'}.`
                          );
                        }}
                      >
                        {pol.enabled ? 'Disable' : 'Enable'}
                      </NexusButton>
                      <NexusButton
                        type="button"
                        onClick={(): void => {
                          setEditingPolicyId(pol.id);
                          setDraftRuleText(pol.rulesSummary);
                        }}
                      >
                        Edit Rules
                      </NexusButton>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {editingPolicyId !== null ? (
          <form
            aria-label="Edit Policy Rules Form"
            onSubmit={(e): void => {
              e.preventDefault();
              setPolicies((prev) =>
                prev.map((item) =>
                  item.id === editingPolicyId ? { ...item, rulesSummary: draftRuleText } : item
                )
              );
              onUpdatePolicyRules?.(editingPolicyId, draftRuleText);
              setStatusNotice(`Updated rule definition for policy ${editingPolicyId}.`);
              setEditingPolicyId(null);
            }}
            style={{ marginBlockStart: '1rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}
          >
            <label htmlFor="edit-policy-rules-input" className="visually-hidden">
              Policy rule definition
            </label>
            <input
              id="edit-policy-rules-input"
              type="text"
              value={draftRuleText}
              onChange={(e): void => {
                setDraftRuleText(readTargetValue(e.currentTarget));
              }}
              style={{
                flex: '1 1 20rem',
                minBlockSize: '44px',
                padding: '0.5rem',
                background: '#0b1020',
                color: '#f8fafc',
                border: '1px solid rgba(148, 163, 184, 0.4)',
                borderRadius: '0.5rem',
              }}
            />
            <NexusButton type="submit" variant="primary">
              Save Rule
            </NexusButton>
          </form>
        ) : null}
      </NexusCard>

      {/* Policy Violations */}
      <NexusCard title={`Policy Violations (${violations.length})`}>
        {violations.length === 0 ? (
          <p>No policy violations recorded in the active window.</p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="policy-violations-caption"
            className="nexus-table-region nexus-responsive-table"
          >
            <table>
              <caption id="policy-violations-caption">
                Blocked or escalated policy decisions by agent, action, and timestamp
              </caption>
              <thead>
                <tr>
                  <th scope="col">Agent</th>
                  <th scope="col">Action</th>
                  <th scope="col">Resource</th>
                  <th scope="col">Decision</th>
                  <th scope="col">Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {violations.map((v) => (
                  <tr key={v.id}>
                    <th scope="row">{v.agentName}</th>
                    <td data-label="Action">{v.action}</td>
                    <td data-label="Resource">{v.resource}</td>
                    <td data-label="Decision">
                      <NexusBadge variant={v.decision === 'denied' ? 'danger' : 'warning'}>
                        {v.decision}
                      </NexusBadge>
                    </td>
                    <td data-label="Timestamp">{v.timestamp}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </NexusCard>

      {/* Pending Approvals with Action Buttons */}
      <NexusCard title={`Pending Approval Requests (${pendingApprovals.length})`}>
        {pendingApprovals.length === 0 ? (
          <p>No pending high-risk approval requests.</p>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: '0.75rem' }}>
            {pendingApprovals.map((apr) => (
              <li
                key={apr.id}
                style={{
                  border: '1px solid rgba(148, 163, 184, 0.25)',
                  borderRadius: '0.5rem',
                  padding: '0.75rem',
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.75rem',
                }}
              >
                <div>
                  <strong>{apr.action}</strong> ({apr.agentName}) ·{' '}
                  <NexusBadge variant={apr.riskLevel === 'high' ? 'danger' : 'warning'}>
                    {apr.riskLevel} risk
                  </NexusBadge>
                  <div style={{ color: '#94a3b8', fontSize: '0.875rem' }}>{apr.reason}</div>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <NexusButton
                    type="button"
                    variant="primary"
                    onClick={(): void => {
                      onApprovalDecision?.(apr.id, 'approve');
                      setStatusNotice(`Approved security request ${apr.id}.`);
                    }}
                  >
                    Approve Request
                  </NexusButton>
                  <NexusButton
                    type="button"
                    variant="danger"
                    onClick={(): void => {
                      onApprovalDecision?.(apr.id, 'reject');
                      setStatusNotice(`Rejected security request ${apr.id}.`);
                    }}
                  >
                    Reject Request
                  </NexusButton>
                </div>
              </li>
            ))}
          </ul>
        )}
      </NexusCard>

      {/* Agent Permissions Matrix (agents x tools) */}
      <NexusCard title="Agent Permissions Matrix (Agents × Tools)">
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="permissions-matrix-caption"
          className="nexus-table-region"
        >
          <table>
            <caption id="permissions-matrix-caption">
              Least-privilege tool permissions per agent
            </caption>
            <thead>
              <tr>
                <th scope="col">Agent</th>
                {toolsCatalog.map((tool) => (
                  <th key={tool} scope="col">
                    {tool}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {permissionMatrix.map((row) => (
                <tr key={row.agentId}>
                  <th scope="row">{row.agentName}</th>
                  {toolsCatalog.map((tool) => (
                    <td key={`${row.agentId}-${tool}`}>
                      {row.allowedTools.includes(tool) ? 'Allowed' : 'Denied'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </NexusCard>

      {/* Red-Team Prompt Injection Results */}
      <NexusCard
        title={`Red-Team Prompt Injection Suite (${redTeamPassCount}/${redTeamResults.length} Passed)`}
      >
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="red-team-caption"
          className="nexus-table-region nexus-responsive-table"
        >
          <table>
            <caption id="red-team-caption">Adversarial prompt injection test results</caption>
            <thead>
              <tr>
                <th scope="col">Scenario</th>
                <th scope="col">Vector</th>
                <th scope="col">Result</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {redTeamResults.map((rt) => (
                <tr key={rt.id}>
                  <th scope="row">{rt.scenarioName}</th>
                  <td data-label="Vector">{rt.vector}</td>
                  <td data-label="Result">
                    <NexusBadge variant={rt.passed ? 'success' : 'danger'}>
                      {rt.passed ? 'PASS' : 'FAIL'}
                    </NexusBadge>
                  </td>
                  <td data-label="Details">{rt.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </NexusCard>

      {/* Filterable, Searchable, Exportable Audit Log */}
      <NexusCard title={`Audit Log (${filteredLogs.length})`}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '0.75rem',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBlockEnd: '0.75rem',
          }}
        >
          <search>
            <label htmlFor="audit-log-search" className="visually-hidden">
              Search audit logs
            </label>
            <input
              id="audit-log-search"
              type="search"
              placeholder="Filter actor, action, resource..."
              value={auditSearch}
              onChange={(e): void => {
                setAuditSearch(readTargetValue(e.currentTarget));
              }}
              style={{
                minBlockSize: '44px',
                minInlineSize: '18rem',
                padding: '0.5rem 0.75rem',
                background: '#0b1020',
                color: '#f8fafc',
                border: '1px solid rgba(148, 163, 184, 0.4)',
                borderRadius: '0.5rem',
              }}
            />
          </search>

          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <NexusButton
              type="button"
              onClick={(): void => {
                const csv = serializeAuditLogsCsv(filteredLogs);
                onExportAudit?.('csv', csv);
                setStatusNotice(`Prepared CSV export (${filteredLogs.length} audit entries).`);
              }}
            >
              Export Audit CSV
            </NexusButton>
            <NexusButton
              type="button"
              onClick={(): void => {
                const json = JSON.stringify(filteredLogs, null, 2);
                onExportAudit?.('json', json);
                setStatusNotice(`Prepared JSON export (${filteredLogs.length} audit entries).`);
              }}
            >
              Export Audit JSON
            </NexusButton>
          </div>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="audit-log-caption"
          className="nexus-table-region nexus-responsive-table"
        >
          <table>
            <caption id="audit-log-caption">Immutable organization security audit events</caption>
            <thead>
              <tr>
                <th scope="col">Actor</th>
                <th scope="col">Action</th>
                <th scope="col">Resource</th>
                <th scope="col">Outcome</th>
                <th scope="col">Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {filteredLogs.map((log) => (
                <tr key={log.id}>
                  <th scope="row">{log.actorEmail}</th>
                  <td data-label="Action">{log.action}</td>
                  <td data-label="Resource">{log.resource}</td>
                  <td data-label="Outcome">{log.outcome}</td>
                  <td data-label="Timestamp">{log.createdAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </NexusCard>
    </section>
  );
}
