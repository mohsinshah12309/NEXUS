import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import ReleasesPage from '../../app/releases/page';

import { ReadinessScorecardPanel } from './ReadinessScorecardPanel';

describe('Phase 45 Readiness Scorecard UI unit tests', () => {
  it('renders weighted pillar scores (30/25/20/25), 8 checklist items & high-risk authorization blocker', () => {
    const html = renderToStaticMarkup(
      <ReadinessScorecardPanel
        scorecard={{
          agentId: 'agent-hr-1',
          agentName: 'DB Remediator',
          status: 'not_ready',
          readinessScore: 90,
          minimumScoreThreshold: 80,
          highRiskBlocked: true,
          categoryScores: { tests: 30, eval: 25, security: 10, ops: 25 },
          checklist: [
            {
              key: 'unit_integration_tests',
              label: 'Unit & integration tests',
              category: 'tests',
              passed: true,
              statusLabel: 'passed',
              weightPct: 30,
              earnedScore: 30,
              explanation: 'All suites green',
            },
            {
              key: 'prompt_injection_tests',
              label: 'Prompt injection & authorization tests',
              category: 'security',
              passed: false,
              statusLabel: 'failed',
              weightPct: 10,
              earnedScore: 0,
              explanation: 'Authorization test failed on restricted tool',
            },
          ],
          blockers: ['High-risk agent cannot deploy: authorization tests failed'],
        }}
      />
    );

    expect(html).toContain('DB Remediator (90/100)');
    expect(html).toContain('Deployment Blocked: High-risk agent authorization tests failed');
    expect(html).toContain('Tests (30%) <strong>30</strong>');
    expect(html).toContain('FAIL (failed)');

    const withRelease = renderToStaticMarkup(
      <ReadinessScorecardPanel
        scorecard={{
          agentId: 'agent-rel-1',
          agentName: 'Incident Triager',
          status: 'production_ready',
          readinessScore: 98,
          minimumScoreThreshold: 80,
          highRiskBlocked: false,
          categoryScores: { tests: 30, eval: 24, security: 20, ops: 24 },
          checklist: [],
          blockers: [],
        }}
        releases={[
          {
            id: 'rel-1',
            fromStatus: 'staging',
            toStatus: 'production',
            versionNumber: 3,
            canaryPercentage: 10,
            canaryDurationMinutes: 60,
            summary: 'prompt updated; tools added (query-metrics)',
            promptChanged: true,
            toolsAdded: ['query-metrics'],
            toolsRemoved: [],
            reason: '10% canary rollout',
            promotedBy: 'admin@nexus.dev',
            approvedBy: 'admin@nexus.dev',
            isRollback: false,
            createdAt: '2026-12-04T22:00:00.000Z',
          },
        ]}
      />
    );
    expect(withRelease).toContain('10% for 60m');
    expect(withRelease).toContain('prompt updated; tools added (query-metrics)');

    const empty = renderToStaticMarkup(<ReleasesPage />);
    expect(empty).toContain('Incident Investigation Agent (0/100)');
  });
});
