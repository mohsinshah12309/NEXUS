'use client';

/**
 * @nexus/web - Production Readiness Scorecard & Release UI
 * Phase 45: Weighted Score (Tests 30%, Eval 25%, Security 20%, Ops 25%) & Checklist Explanations
 */

import { SceneIntro } from '../layout/Studio';

import type {
  UiAgentReleaseItem,
  UiAgentVersionItem,
  UiCanaryDeploymentItem,
  UiReadinessScorecard,
} from './release-types';

export interface ReadinessScorecardPanelProps {
  readonly scorecard: UiReadinessScorecard;
  readonly releases?: readonly UiAgentReleaseItem[] | undefined;
  readonly versions?: readonly UiAgentVersionItem[] | undefined;
  readonly activeCanary?: UiCanaryDeploymentItem | null | undefined;
  readonly canaryHistory?: readonly UiCanaryDeploymentItem[] | undefined;
  readonly onPromote?: ((agentId: string) => void) | undefined;
  readonly onRollback?: ((versionId: string) => void) | undefined;
  readonly onEvaluateCanary?: ((canaryId: string) => void) | undefined;
}

export function ReadinessScorecardPanel({
  scorecard,
  releases = [],
  versions = [],
  activeCanary = null,
  canaryHistory = [],
  onPromote,
  onRollback,
  onEvaluateCanary,
}: ReadinessScorecardPanelProps): JSX.Element {
  const ready =
    !scorecard.highRiskBlocked &&
    scorecard.blockers.length === 0 &&
    scorecard.readinessScore >= scorecard.minimumScoreThreshold;

  return (
    <section aria-label="Production Readiness Scorecard">
      <SceneIntro route="releases">
        <h1>Releases</h1>
      </SceneIntro>
      <header>
        <h2>
          Production Readiness Scorecard — {scorecard.agentName} ({scorecard.readinessScore}/100)
        </h2>
        <p>
          Weighted Pillars: Tests (30%) <strong>{scorecard.categoryScores.tests}</strong> · Eval
          (25%) <strong>{scorecard.categoryScores.eval}</strong> · Security (20%){' '}
          <strong>{scorecard.categoryScores.security}</strong> · Ops (25%){' '}
          <strong>{scorecard.categoryScores.ops}</strong> · Threshold:{' '}
          {scorecard.minimumScoreThreshold}
        </p>
        {scorecard.highRiskBlocked ? (
          <div role="alert">
            Deployment Blocked: High-risk agent authorization tests failed (override disabled even
            at {scorecard.readinessScore}/100).
          </div>
        ) : null}
        {scorecard.blockers.length > 0 ? (
          <div role="status">
            <strong>Blockers:</strong> {scorecard.blockers.join(' · ')}
          </div>
        ) : null}
        {onPromote !== undefined ? (
          <button
            type="button"
            disabled={!ready}
            onClick={(): void => {
              onPromote(scorecard.agentId);
            }}
          >
            Promote Agent
          </button>
        ) : null}
      </header>

      <div
        tabIndex={0}
        role="region"
        aria-labelledby="readiness-checklist-caption"
        style={{ overflow: 'auto', maxInlineSize: '100%' }}
      >
        <table>
          <caption id="readiness-checklist-caption">
            Eight-point weighted readiness checklist and verification status
          </caption>
          <thead>
            <tr>
              <th scope="col">Check</th>
              <th scope="col">Pillar</th>
              <th scope="col">Weight</th>
              <th scope="col">Earned</th>
              <th scope="col">Status</th>
              <th scope="col">Explanation</th>
            </tr>
          </thead>
          <tbody>
            {scorecard.checklist.map((item) => (
              <tr key={item.key}>
                <th scope="row">{item.label}</th>
                <td>{item.category}</td>
                <td>{item.weightPct}%</td>
                <td>{item.earnedScore}</td>
                <td>
                  {item.passed ? item.statusLabel.toUpperCase() : `FAIL (${item.statusLabel})`}
                </td>
                <td>{item.explanation}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {releases.length > 0 ? (
        <section aria-label="Release History & Canary Pipeline">
          <h2>Release Audit &amp; Canary Rollouts</h2>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="release-audit-caption"
            style={{ overflow: 'auto', maxInlineSize: '100%' }}
          >
            <table>
              <caption id="release-audit-caption">
                Environment promotions, canary traffic split, release notes diff &amp; audit trail
              </caption>
              <thead>
                <tr>
                  <th scope="col">Version</th>
                  <th scope="col">Transition</th>
                  <th scope="col">Canary</th>
                  <th scope="col">Release Notes Diff</th>
                  <th scope="col">Reason</th>
                  <th scope="col">Promoted By</th>
                </tr>
              </thead>
              <tbody>
                {releases.map((rel) => (
                  <tr key={rel.id}>
                    <th scope="row">
                      v{rel.versionNumber}
                      {rel.isRollback ? ' (Rollback)' : ''}
                    </th>
                    <td>
                      {rel.fromStatus} &rarr; {rel.toStatus}
                    </td>
                    <td>
                      {rel.canaryPercentage > 0
                        ? `${rel.canaryPercentage}% for ${rel.canaryDurationMinutes}m`
                        : 'Full rollout'}
                    </td>
                    <td>{rel.summary}</td>
                    <td>{rel.reason}</td>
                    <td>{rel.promotedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {versions.length > 0 ? (
        <section aria-label="Immutable Agent Versions and Rollback">
          <h2>Immutable Versions &amp; Instant Rollback</h2>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="agent-versions-caption"
            style={{ overflow: 'auto', maxInlineSize: '100%' }}
          >
            <table>
              <caption id="agent-versions-caption">
                Immutable agent version snapshots, model/tool configuration &amp; rollback actions
              </caption>
              <thead>
                <tr>
                  <th scope="col">Version</th>
                  <th scope="col">Environment</th>
                  <th scope="col">Model</th>
                  <th scope="col">Tools</th>
                  <th scope="col">Eval Pass Rate</th>
                  <th scope="col">Rollback</th>
                </tr>
              </thead>
              <tbody>
                {versions.map((ver) => (
                  <tr key={ver.id}>
                    <th scope="row">v{ver.versionNumber}</th>
                    <td>{ver.status}</td>
                    <td>{ver.modelName}</td>
                    <td>{ver.toolPermissions.join(', ') || 'none'}</td>
                    <td>
                      {ver.passRate !== undefined ? `${(ver.passRate * 100).toFixed(1)}%` : 'N/A'}
                    </td>
                    <td>
                      {onRollback !== undefined ? (
                        <button
                          type="button"
                          onClick={(): void => {
                            onRollback(ver.id);
                          }}
                        >
                          Rollback to v{ver.versionNumber}
                        </button>
                      ) : (
                        <span>Rollback unavailable</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {activeCanary !== null ? (
        <section aria-label="Live Canary Rollout Dashboard">
          <h2>
            Live Canary Rollout — v{activeCanary.canaryVersionNumber} vs Baseline v
            {activeCanary.baselineVersionNumber} ({activeCanary.percentage}% Traffic)
          </h2>
          <p>
            Status: <strong>{activeCanary.status}</strong> · Window: {activeCanary.durationMinutes}m
            {activeCanary.decisionReason !== null ? ` · ${activeCanary.decisionReason}` : ''}
          </p>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="canary-live-comparison-caption"
            style={{ overflow: 'auto', maxInlineSize: '100%' }}
          >
            <table>
              <caption id="canary-live-comparison-caption">
                Live canary error rate, latency and cost compared against baseline
              </caption>
              <thead>
                <tr>
                  <th scope="col">Cohort</th>
                  <th scope="col">Samples</th>
                  <th scope="col">Error Rate</th>
                  <th scope="col">Avg Latency</th>
                  <th scope="col">Avg Cost</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Baseline (v{activeCanary.baselineVersionNumber})</th>
                  <td>{activeCanary.baselineMetrics.sampleCount}</td>
                  <td>{activeCanary.baselineMetrics.errorRatePct.toFixed(2)}%</td>
                  <td>{activeCanary.baselineMetrics.avgLatencyMs.toFixed(1)} ms</td>
                  <td>${activeCanary.baselineMetrics.avgCostUsd.toFixed(4)}</td>
                </tr>
                <tr>
                  <th scope="row">Canary (v{activeCanary.canaryVersionNumber})</th>
                  <td>{activeCanary.canaryMetrics.sampleCount}</td>
                  <td>{activeCanary.canaryMetrics.errorRatePct.toFixed(2)}%</td>
                  <td>{activeCanary.canaryMetrics.avgLatencyMs.toFixed(1)} ms</td>
                  <td>${activeCanary.canaryMetrics.avgCostUsd.toFixed(4)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {onEvaluateCanary !== undefined ? (
            <button
              type="button"
              onClick={(): void => {
                onEvaluateCanary(activeCanary.id);
              }}
            >
              Evaluate Canary Health
            </button>
          ) : null}
        </section>
      ) : null}

      {canaryHistory.length > 0 ? (
        <section aria-label="Canary Deployment History">
          <h2>Canary History</h2>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="canary-history-caption"
            style={{ overflow: 'auto', maxInlineSize: '100%' }}
          >
            <table>
              <caption id="canary-history-caption">Past canary rollouts and outcomes</caption>
              <thead>
                <tr>
                  <th scope="col">Canary</th>
                  <th scope="col">Split</th>
                  <th scope="col">Status</th>
                  <th scope="col">Canary Error Rate</th>
                  <th scope="col">Decision Reason</th>
                </tr>
              </thead>
              <tbody>
                {canaryHistory.map((item) => (
                  <tr key={item.id}>
                    <th scope="row">
                      v{item.canaryVersionNumber} vs v{item.baselineVersionNumber}
                    </th>
                    <td>
                      {item.percentage}% / {item.durationMinutes}m
                    </td>
                    <td>{item.status}</td>
                    <td>{item.canaryMetrics.errorRatePct.toFixed(2)}%</td>
                    <td>{item.decisionReason ?? 'Monitoring'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </section>
  );
}
