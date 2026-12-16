/**
 * @nexus/web - Approvals Route Page
 * Phase 26: Approval Request API & UI
 */

import type {
  ApprovalUiAnalytics,
  ApprovalUiItem,
  ApprovalUiTemplate,
} from '../../components/approvals/approval-types';
import { ApprovalsDashboard } from '../../components/approvals/ApprovalsDashboard';
import { LiveIncidents } from '../../components/dashboard/LiveIncidents';
import { NexusNavShell } from '../../components/layout/NexusNavShell';

const DEFAULT_TEMPLATES: readonly ApprovalUiTemplate[] = [
  {
    id: 'tpl-restart-service',
    name: 'Restart Service',
    action: 'restart-service',
    description: 'Controlled rolling restart of degraded workload',
    defaultRiskLevel: 'high',
    requiredPermissions: ['executions:approve', 'executions:write'],
  },
  {
    id: 'tpl-rollback-deployment',
    name: 'Rollback Deployment',
    action: 'rollback-deployment',
    description: 'Roll back deployment revision',
    defaultRiskLevel: 'high',
    requiredPermissions: ['executions:approve', 'workflows:write'],
  },
  {
    id: 'tpl-scale-resource',
    name: 'Scale Resource Replicas',
    action: 'scale-resource',
    description: 'Horizontal replica scaling',
    defaultRiskLevel: 'low',
    requiredPermissions: ['executions:approve'],
  },
];

export interface ApprovalsPageProps {
  readonly organizationName?: string | undefined;
  readonly approvals?: readonly ApprovalUiItem[] | undefined;
  readonly analytics?: ApprovalUiAnalytics | undefined;
}

export default function ApprovalsPage({
  organizationName = 'NEXUS Organization',
  approvals = [],
  analytics = {
    totalCount: 0,
    statusCounts: { pending: 0, approved: 0, rejected: 0, expired: 0, revoked: 0 },
    approvalRate: 0,
    averageDecisionTimeMs: 0,
  },
}: ApprovalsPageProps): JSX.Element {
  return (
    <NexusNavShell currentRoute="approvals" organizationName={organizationName}>
      <LiveIncidents />
      <details>
        <summary>Approval templates and sample analytics</summary>
        <ApprovalsDashboard
          organizationName={organizationName}
          approvals={approvals}
          templates={DEFAULT_TEMPLATES}
          analytics={analytics}
        />
      </details>
    </NexusNavShell>
  );
}
