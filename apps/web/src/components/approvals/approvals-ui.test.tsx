import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import ApprovalsPage from '../../app/approvals/page';

import { canBulkSelectForLowRiskDecision, formatDecisionLatency } from './approval-types';
import { ApprovalsDashboard } from './ApprovalsDashboard';

describe('Phase 26 Approvals UI components unit tests', () => {
  it('renders full approval context (evidence, risk, agent, history, escalation, bulk low-risk, templates, analytics)', () => {
    const html = renderToStaticMarkup(
      <ApprovalsDashboard
        organizationName="Acme Reliability"
        selectedApprovalId="apr-1"
        approvals={[
          {
            id: 'apr-1',
            organizationId: 'org-1',
            executionId: 'exec-1',
            action: 'rollback-deployment',
            reason: 'DB pool exhausted after rev-42',
            riskLevel: 'high',
            proposedBy: 'agent-planner-1',
            status: 'pending',
            escalated: true,
            expiresAt: '2026-12-04T12:00:00.000Z',
            context: {
              whatAction: 'Roll back checkout-service rev-42 -> rev-41',
              why: '92% confidence RCA evidence',
              system: 'checkout-service',
              evidence: ['FATAL: remaining connection slots are reserved', 'Deployed at 10:50Z'],
              permissionsRequired: ['executions:approve', 'workflows:write'],
            },
            decidedBy: null,
            decidedAt: null,
            comment: null,
            decisionHistory: [
              {
                action: 'APPROVAL_REQUESTED',
                actorUserId: null,
                reason: 'Requested by agent-planner-1',
                ipAddress: null,
                createdAt: '2026-12-04T11:00:00.000Z',
              },
              {
                action: 'APPROVAL_ESCALATED',
                actorUserId: null,
                reason: 'Exceeded 30-minute SLA',
                ipAddress: null,
                createdAt: '2026-12-04T11:31:00.000Z',
              },
            ],
          },
          {
            id: 'apr-2',
            organizationId: 'org-1',
            executionId: 'exec-2',
            action: 'scale-resource',
            reason: 'Add 2 headroom replicas',
            riskLevel: 'low',
            proposedBy: 'agent-planner-2',
            status: 'pending',
            escalated: false,
            expiresAt: '2026-12-04T12:30:00.000Z',
            context: {
              whatAction: 'Scale worker replicas to 6',
              why: 'Traffic buffer',
              system: 'worker',
              evidence: ['CPU utilization at 76%'],
              permissionsRequired: ['executions:approve'],
            },
            decidedBy: null,
            decidedAt: null,
            comment: null,
          },
        ]}
        templates={[
          {
            id: 'tpl-rollback',
            name: 'Rollback Deployment',
            action: 'rollback-deployment',
            description: 'Restore previous revision',
            defaultRiskLevel: 'high',
            requiredPermissions: ['executions:approve'],
          },
        ]}
        analytics={{
          totalCount: 10,
          statusCounts: { pending: 2, approved: 6, rejected: 1, expired: 1, revoked: 0 },
          approvalRate: 0.86,
          averageDecisionTimeMs: 42_000,
        }}
      />
    );

    expect(html).toContain('Human Approvals — Acme Reliability');
    expect(html).toContain('ESCALATED &gt; 30m');
    expect(html).toContain('Bulk Approve Low-Risk');
    expect(html).toContain('FATAL: remaining connection slots are reserved');
    expect(html).toContain('agent-planner-1');
    expect(html).toContain('APPROVAL_ESCALATED');
    expect(html).toContain('Approval Rate: 86%');
    expect(html).toContain('Avg Decision Time: 42s');

    expect(formatDecisionLatency(125_000)).toBe('2m 5s');
    expect(
      canBulkSelectForLowRiskDecision({
        id: 'apr-1',
        organizationId: 'org-1',
        executionId: 'e1',
        action: 'rollback-deployment',
        reason: 'r',
        riskLevel: 'high',
        proposedBy: 'a',
        status: 'pending',
        escalated: false,
        expiresAt: '2026-12-04T12:00:00.000Z',
        context: {
          whatAction: 'x',
          why: 'y',
          system: 's',
          evidence: [],
          permissionsRequired: [],
        },
        decidedBy: null,
        decidedAt: null,
        comment: null,
      })
    ).toBe(false);

    const defaultPageHtml = renderToStaticMarkup(<ApprovalsPage />);
    expect(defaultPageHtml).toContain('Restart Service');
  });
});
