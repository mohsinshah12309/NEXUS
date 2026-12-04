'use client';

/**
 * @nexus/web - Human-in-the-Loop Approvals Dashboard Component
 * Phase 26: Approval Request API & UI
 */

import {
  type ApprovalUiAnalytics,
  type ApprovalUiItem,
  type ApprovalUiTemplate,
  canBulkSelectForLowRiskDecision,
  formatDecisionLatency,
} from './approval-types';

export interface ApprovalsDashboardProps {
  readonly organizationName: string;
  readonly approvals: readonly ApprovalUiItem[];
  readonly templates: readonly ApprovalUiTemplate[];
  readonly analytics: ApprovalUiAnalytics;
  readonly selectedApprovalId?: string | undefined;
  readonly onDecision?: ((approvalId: string, decision: 'approve' | 'reject') => void) | undefined;
  readonly onRevoke?: ((approvalId: string) => void) | undefined;
  readonly onBulkApproveLowRisk?: ((approvalIds: readonly string[]) => void) | undefined;
}

export function ApprovalsDashboard({
  organizationName,
  approvals,
  templates,
  analytics,
  selectedApprovalId,
  onDecision,
  onRevoke,
  onBulkApproveLowRisk,
}: ApprovalsDashboardProps): JSX.Element {
  const lowRiskPending = approvals.filter(canBulkSelectForLowRiskDecision);
  const focusedApproval =
    approvals.find((item) => item.id === selectedApprovalId) ?? approvals[0] ?? undefined;

  return (
    <section aria-label="Approvals Management Console">
      <header>
        <h1>Human Approvals — {organizationName}</h1>
        <p>Review pending high-risk actions, inspect RCA evidence, and audit decisions.</p>
      </header>

      <div aria-label="Approval Analytics">
        <div>Pending: {analytics.statusCounts.pending}</div>
        <div>Approved: {analytics.statusCounts.approved}</div>
        <div>Rejected: {analytics.statusCounts.rejected}</div>
        <div>Expired: {analytics.statusCounts.expired}</div>
        <div>Revoked: {analytics.statusCounts.revoked}</div>
        <div>Approval Rate: {Math.round(analytics.approvalRate * 100)}%</div>
        <div>Avg Decision Time: {formatDecisionLatency(analytics.averageDecisionTimeMs)}</div>
      </div>

      {lowRiskPending.length > 0 && (
        <div role="region" aria-label="Bulk Low-Risk Approvals">
          <span>{lowRiskPending.length} low-risk approval(s) eligible for bulk decision</span>
          <button
            type="button"
            onClick={() => onBulkApproveLowRisk?.(lowRiskPending.map((item) => item.id))}
          >
            Bulk Approve Low-Risk
          </button>
        </div>
      )}

      <div>
        <h2>Approval Templates</h2>
        <ul>
          {templates.map((template) => (
            <li key={template.id}>
              <strong>{template.name}</strong> ({template.defaultRiskLevel}) — {template.action}:{' '}
              {template.description}
            </li>
          ))}
        </ul>
      </div>

      <div>
        <h2>Approval Queue</h2>
        <ul>
          {approvals.map((item) => (
            <li key={item.id}>
              <div>
                <strong>{item.action}</strong> — Risk: <span>{item.riskLevel}</span> — Status:{' '}
                <span>{item.status}</span>
                {item.escalated && <span> [ESCALATED &gt; 30m]</span>}
              </div>
              <div>
                Proposed by Agent: <code>{item.proposedBy}</code> | Execution:{' '}
                <code>{item.executionId}</code>
              </div>
              <div>Reason: {item.reason}</div>
              {item.status === 'pending' && (
                <div>
                  <button type="button" onClick={() => onDecision?.(item.id, 'approve')}>
                    Approve
                  </button>
                  <button type="button" onClick={() => onDecision?.(item.id, 'reject')}>
                    Reject
                  </button>
                  <button type="button" onClick={() => onRevoke?.(item.id)}>
                    Revoke
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>

      {focusedApproval !== undefined && (
        <article aria-label="Selected Approval Context">
          <h2>Approval Context: {focusedApproval.action}</h2>
          <p>System: {focusedApproval.context.system}</p>
          <p>What Action: {focusedApproval.context.whatAction}</p>
          <p>Why: {focusedApproval.context.why}</p>
          <p>Agent Identity: {focusedApproval.proposedBy}</p>
          <p>Required Permissions: {focusedApproval.context.permissionsRequired.join(', ')}</p>

          <h3>Evidence</h3>
          <ul>
            {focusedApproval.context.evidence.map((entry, idx) => (
              <li key={`${focusedApproval.id}-ev-${idx}`}>{entry}</li>
            ))}
          </ul>

          <h3>Decision & Audit History</h3>
          <ul>
            {(focusedApproval.decisionHistory ?? []).map((historyItem, idx) => (
              <li key={`${focusedApproval.id}-hist-${idx}`}>
                {historyItem.action} — {historyItem.reason} ({historyItem.createdAt})
              </li>
            ))}
          </ul>
        </article>
      )}
    </section>
  );
}
