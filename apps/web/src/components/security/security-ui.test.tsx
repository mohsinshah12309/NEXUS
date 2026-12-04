import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import SecurityCenterPage from '../../app/security/page';

import { calculateSecurityScore, filterAuditLogs, serializeAuditLogsCsv } from './security-types';

describe('Phase 52 Security Center UI unit tests', () => {
  it('computes security score, filters audit logs, exports CSV, and renders all Security Center panels', () => {
    const score = calculateSecurityScore({
      redTeamResults: [
        { id: '1', scenarioName: 'Injection', vector: 'logs', passed: true, details: 'blocked' },
        { id: '2', scenarioName: 'Spoofing', vector: 'headers', passed: true, details: 'blocked' },
      ],
      violations: [
        {
          id: 'v1',
          agentId: 'a1',
          agentName: 'Exec',
          action: 'drop_table',
          resource: 'prod-db',
          decision: 'denied',
          reason: 'denied',
          timestamp: '2026-12-04T20:00:00.000Z',
        },
      ],
      pendingApprovalsCount: 1,
    });
    expect(score).toBe(92);

    const logs = [
      {
        id: 'a1',
        actorEmail: 'secops@nexus.dev',
        action: 'POLICY_TOGGLED',
        resource: 'pol-1',
        outcome: 'allowed' as const,
        createdAt: '2026-12-04T20:00:00.000Z',
      },
      {
        id: 'a2',
        actorEmail: 'dev@nexus.dev',
        action: 'LOGIN',
        resource: 'auth',
        outcome: 'denied' as const,
        createdAt: '2026-12-04T20:01:00.000Z',
      },
    ];
    expect(filterAuditLogs(logs, 'POLICY')).toHaveLength(1);
    const csv = serializeAuditLogsCsv(logs);
    expect(csv).toContain('secops@nexus.dev');

    const html = renderToStaticMarkup(<SecurityCenterPage />);
    expect(html).toContain('Security &amp; Governance Center');
    expect(html).toContain('Policy-as-Code Rules');
    expect(html).toContain('Edit Rules');
    expect(html).toContain('Policy Violations');
    expect(html).toContain('Approve Request');
    expect(html).toContain('Agent Permissions Matrix (Agents × Tools)');
    expect(html).toContain('Red-Team Prompt Injection Suite');
    expect(html).toContain('Export Audit CSV');
  });
});
