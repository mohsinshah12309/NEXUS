'use client';

/**
 * @nexus/web - Human-in-the-Loop Approvals Dashboard Component
 * Phase 26 & Phase 66: Approval Request API & Live Web UI Wiring
 */

import { useCallback, useMemo, useState } from 'react';

import { NexusWebApiClient } from '../../lib/api-client';
import { formatApiErrorMessage, useLiveApiSync } from '../../lib/use-live-api-sync';
import { LiveSyncStatusBar } from '../ui/LiveSyncStatusBar';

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
  readonly apiBaseUrl?: string | undefined;
  readonly autoSync?: boolean | undefined;
  readonly onDecision?: ((approvalId: string, decision: 'approve' | 'reject') => void) | undefined;
  readonly onRevoke?: ((approvalId: string) => void) | undefined;
  readonly onBulkApproveLowRisk?: ((approvalIds: readonly string[]) => void) | undefined;
}

interface ApprovalsLivePayload {
  readonly approvals: readonly ApprovalUiItem[];
  readonly templates: readonly ApprovalUiTemplate[];
  readonly analytics: ApprovalUiAnalytics;
}

export function ApprovalsDashboard({
  organizationName,
  approvals,
  templates,
  analytics,
  selectedApprovalId,
  apiBaseUrl = '/api/v1',
  autoSync = true,
  onDecision,
  onRevoke,
  onBulkApproveLowRisk,
}: ApprovalsDashboardProps): JSX.Element {
  const client = useMemo(() => new NexusWebApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const [activeSelectedId, setActiveSelectedId] = useState<string | undefined>(selectedApprovalId);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const fetchApprovals = useCallback(
    async (signal: AbortSignal): Promise<ApprovalsLivePayload> => {
      const [pendingRes, templatesRes, analyticsRes] = await Promise.all([
        client.listPendingApprovals(signal),
        client.getApprovalTemplates(signal),
        client.getApprovalAnalytics(signal),
      ]);
      return {
        approvals: pendingRes.items,
        templates: templatesRes.items.length > 0 ? templatesRes.items : templates,
        analytics: analyticsRes,
      };
    },
    [client, templates]
  );

  const sync = useLiveApiSync<ApprovalsLivePayload>({
    initialData: { approvals, templates, analytics },
    fetchData: fetchApprovals,
    enabled: autoSync,
  });

  const liveApprovals = sync.data.approvals;
  const liveTemplates = sync.data.templates;
  const liveAnalytics = sync.data.analytics;

  const lowRiskPending = liveApprovals.filter(canBulkSelectForLowRiskDecision);
  const focusedApproval =
    liveApprovals.find((item) => item.id === (activeSelectedId ?? selectedApprovalId)) ??
    liveApprovals[0] ??
    undefined;

  const handleDecision = async (
    approvalId: string,
    decision: 'approve' | 'reject'
  ): Promise<void> => {
    if (onDecision !== undefined) {
      onDecision(approvalId, decision);
      return;
    }
    setBusyId(approvalId);
    setActionError(null);
    setActionNotice(null);
    try {
      const updated = await client.decideApproval(approvalId, { decision });
      await sync.refresh();
      setActionNotice(
        `Approval ${updated.id} ${updated.status === 'approved' ? 'approved' : 'rejected'} via live API.`
      );
    } catch (err: unknown) {
      setActionError(
        `Live approval ${decision} failed: ${formatApiErrorMessage(err, 'API request failed')}`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRevoke = async (approvalId: string): Promise<void> => {
    if (onRevoke !== undefined) {
      onRevoke(approvalId);
      return;
    }
    setBusyId(approvalId);
    setActionError(null);
    setActionNotice(null);
    try {
      const updated = await client.revokeApproval(approvalId, 'Revoked from NEXUS Web Console');
      await sync.refresh();
      setActionNotice(`Approval ${updated.id} revoked via live API.`);
    } catch (err: unknown) {
      setActionError(`Live revoke failed: ${formatApiErrorMessage(err, 'API request failed')}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleBulkApprove = async (approvalIds: readonly string[]): Promise<void> => {
    if (onBulkApproveLowRisk !== undefined) {
      onBulkApproveLowRisk(approvalIds);
      return;
    }
    setBusyId('bulk');
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await client.bulkDecideApprovals({
        approvalIds,
        decision: 'approve',
      });
      await sync.refresh();
      setActionNotice(`Bulk approved ${res.updatedCount} low-risk approval(s) via live API.`);
    } catch (err: unknown) {
      setActionError(
        `Live bulk approval failed: ${formatApiErrorMessage(err, 'API request failed')}`
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-label="Approvals Management Console">
      <header>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
          }}
        >
          <div>
            <h1>Human Approvals — {organizationName}</h1>
            <p>Review pending high-risk actions, inspect RCA evidence, and audit decisions.</p>
          </div>
          <LiveSyncStatusBar
            status={sync.status}
            isSyncing={sync.isSyncing}
            lastSyncedAt={sync.lastSyncedAt}
            errorMessage={sync.errorMessage}
            onRefresh={() => {
              void sync.refresh();
            }}
          />
        </div>
      </header>

      {actionError !== null ? <div role="alert">{actionError}</div> : null}
      {actionNotice !== null ? (
        <div role="status" aria-live="polite">
          {actionNotice}
        </div>
      ) : null}

      <div aria-label="Approval Analytics">
        <div>Pending: {liveAnalytics.statusCounts.pending}</div>
        <div>Approved: {liveAnalytics.statusCounts.approved}</div>
        <div>Rejected: {liveAnalytics.statusCounts.rejected}</div>
        <div>Expired: {liveAnalytics.statusCounts.expired}</div>
        <div>Revoked: {liveAnalytics.statusCounts.revoked}</div>
        <div>Approval Rate: {Math.round(liveAnalytics.approvalRate * 100)}%</div>
        <div>Avg Decision Time: {formatDecisionLatency(liveAnalytics.averageDecisionTimeMs)}</div>
      </div>

      {lowRiskPending.length > 0 && (
        <div role="region" aria-label="Bulk Low-Risk Approvals">
          <span>{lowRiskPending.length} low-risk approval(s) eligible for bulk decision</span>
          <button
            type="button"
            disabled={busyId !== null}
            onClick={() => {
              void handleBulkApprove(lowRiskPending.map((item) => item.id));
            }}
          >
            Bulk Approve Low-Risk
          </button>
        </div>
      )}

      <div>
        <h2>Approval Templates</h2>
        <ul>
          {liveTemplates.map((template) => (
            <li key={template.id}>
              <strong>{template.name}</strong> ({template.defaultRiskLevel}) — {template.action}:{' '}
              {template.description}
            </li>
          ))}
        </ul>
      </div>

      <div>
        <h2>Approval Queue</h2>
        {liveApprovals.length === 0 ? (
          <p>No pending approval requests in queue.</p>
        ) : (
          <ul>
            {liveApprovals.map((item) => (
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
                <div role="group" aria-label={`Actions for ${item.action}`}>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSelectedId(item.id);
                    }}
                  >
                    Inspect Context
                  </button>
                  {item.status === 'pending' && (
                    <>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => {
                          void handleDecision(item.id, 'approve');
                        }}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => {
                          void handleDecision(item.id, 'reject');
                        }}
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => {
                          void handleRevoke(item.id);
                        }}
                      >
                        Revoke
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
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
