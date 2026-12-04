'use client';

/**
 * @nexus/web - Failure Lab Chaos Injection Console (/failure-lab)
 * Phase 54: Scenario selector, config form, Run Chaos Test, recovery results table,
 * resilience score & downloadable PDF report (staging/sandbox lock by default)
 */

import { useState } from 'react';

import {
  CHAOS_SCENARIOS,
  type ChaosEnvironment,
  type ChaosScenario,
  calculateChaosResilienceScore,
  runDeterministicChaosExperiment,
} from '@nexus/shared/failure-lab';

import { buildPdfDataHref } from '../../lib/pdf-export';
import { readTargetValue } from '../ui/form-helpers';
import { NexusBadge, NexusButton, NexusCard } from '../ui/primitives';

export interface UiChaosExperimentItem {
  readonly id: string;
  readonly targetAgentId: string;
  readonly scenario: ChaosScenario;
  readonly environment: ChaosEnvironment;
  readonly probability: number;
  readonly durationSeconds: number;
  readonly injectedCount: number;
  readonly handledCount: number;
  readonly recoveryTimeMs: number;
  readonly resilienceScorePct: number;
  readonly systemResponse: string;
  readonly createdAt: string;
}

export interface FailureLabDashboardProps {
  readonly organizationName: string;
  readonly initialResults?: readonly UiChaosExperimentItem[] | undefined;
  readonly availableAgents?: readonly string[] | undefined;
  readonly environment?: ChaosEnvironment | undefined;
}

export function FailureLabDashboard({
  organizationName,
  initialResults = [],
  availableAgents = ['triage-agent', 'investigation-agent', 'execution-agent'],
  environment = 'staging',
}: FailureLabDashboardProps): JSX.Element {
  const [scenario, setScenario] = useState<ChaosScenario>('llm_timeout');
  const [probability, setProbability] = useState('0.25');
  const [durationSeconds, setDurationSeconds] = useState('30');
  const [targetAgentId, setTargetAgentId] = useState(availableAgents[0] ?? 'triage-agent');
  const [results, setResults] = useState<readonly UiChaosExperimentItem[]>(initialResults);
  const [notice, setNotice] = useState<string | null>(null);

  const resilienceScorePct = calculateChaosResilienceScore(results);
  const pdfHref = buildPdfDataHref({
    title: `NEXUS Chaos Resilience Report - ${organizationName}`,
    lines: [
      `Environment Safety Mode: ${environment} (staging/sandbox only by default)`,
      `Overall Resilience Score: ${resilienceScorePct}%`,
      ...results.map(
        (r) =>
          `${r.scenario} [${r.targetAgentId}]: ${r.handledCount}/${r.injectedCount} handled (${r.recoveryTimeMs}ms)`
      ),
    ],
  });

  return (
    <section aria-label="Failure Lab Chaos Injection" style={{ display: 'grid', gap: '1.25rem' }}>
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
          <h1>Failure Lab Chaos Console — {organizationName}</h1>
          <p style={{ color: '#94a3b8' }}>
            Controlled fault injection into agent workflows.{' '}
            <NexusBadge variant={environment === 'production' ? 'danger' : 'success'}>
              Safety Guard: {environment} (Sandbox/Staging Only by Default)
            </NexusBadge>
          </p>
        </div>

        <NexusCard title="Resilience Score">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <strong style={{ fontSize: '1.75rem', color: '#6ee7b7' }}>
              {resilienceScorePct.toFixed(1)}%
            </strong>
            <a
              href={pdfHref}
              download="nexus-chaos-report.pdf"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                minBlockSize: '44px',
                padding: '0.45rem 0.85rem',
                borderRadius: '0.5rem',
                border: '1px solid rgba(148, 163, 184, 0.35)',
                color: '#f8fafc',
                textDecoration: 'none',
              }}
            >
              Download Chaos PDF
            </a>
          </div>
        </NexusCard>
      </header>

      <NexusCard title="Configure & Inject Chaos Scenario">
        <form
          onSubmit={(event): void => {
            event.preventDefault();
            if (environment === 'production') {
              setNotice('Blocked: chaos injection disabled in production by default.');
              return;
            }
            const prob = Number.parseFloat(probability) || 0.25;
            const dur = Number.parseInt(durationSeconds, 10) || 30;
            const outcome = runDeterministicChaosExperiment({
              scenario,
              probability: prob,
              durationSeconds: dur,
              targetAgentId,
              environment,
            });
            const entry: UiChaosExperimentItem = {
              id: `chaos-ui-${Date.now().toString(36)}`,
              targetAgentId,
              scenario: outcome.scenario,
              environment,
              probability: prob,
              durationSeconds: dur,
              injectedCount: outcome.injectedCount,
              handledCount: outcome.handledCount,
              recoveryTimeMs: outcome.recoveryTimeMs,
              resilienceScorePct: outcome.resilienceScorePct,
              systemResponse: outcome.systemResponse,
              createdAt: new Date().toISOString(),
            };
            setResults((prev) => [entry, ...prev]);
            setNotice(
              `Injected ${outcome.scenario} on ${targetAgentId}: ${outcome.handledCount}/${outcome.injectedCount} handled.`
            );
          }}
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(12rem, 1fr))',
            gap: '0.875rem',
            alignItems: 'end',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            <label htmlFor="chaos-scenario">Scenario</label>
            <select
              id="chaos-scenario"
              name="scenario"
              value={scenario}
              onChange={(e): void => {
                setScenario(readTargetValue(e.currentTarget) as ChaosScenario);
              }}
              style={{
                minBlockSize: '44px',
                padding: '0.5rem',
                background: '#0b1020',
                color: '#f8fafc',
                border: '1px solid rgba(148, 163, 184, 0.4)',
                borderRadius: '0.5rem',
              }}
            >
              {CHAOS_SCENARIOS.map((sc) => (
                <option key={sc} value={sc}>
                  {sc}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            <label htmlFor="chaos-agent">Target Agent</label>
            <select
              id="chaos-agent"
              name="targetAgentId"
              value={targetAgentId}
              onChange={(e): void => {
                setTargetAgentId(readTargetValue(e.currentTarget));
              }}
              style={{
                minBlockSize: '44px',
                padding: '0.5rem',
                background: '#0b1020',
                color: '#f8fafc',
                border: '1px solid rgba(148, 163, 184, 0.4)',
                borderRadius: '0.5rem',
              }}
            >
              {availableAgents.map((agent) => (
                <option key={agent} value={agent}>
                  {agent}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            <label htmlFor="chaos-probability">Probability (0-1)</label>
            <input
              id="chaos-probability"
              name="probability"
              type="text"
              inputMode="decimal"
              value={probability}
              onChange={(e): void => {
                setProbability(readTargetValue(e.currentTarget));
              }}
              style={{
                minBlockSize: '44px',
                padding: '0.5rem',
                background: '#0b1020',
                color: '#f8fafc',
                border: '1px solid rgba(148, 163, 184, 0.4)',
                borderRadius: '0.5rem',
              }}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            <label htmlFor="chaos-duration">Duration (seconds)</label>
            <input
              id="chaos-duration"
              name="durationSeconds"
              type="text"
              inputMode="numeric"
              value={durationSeconds}
              onChange={(e): void => {
                setDurationSeconds(readTargetValue(e.currentTarget));
              }}
              style={{
                minBlockSize: '44px',
                padding: '0.5rem',
                background: '#0b1020',
                color: '#f8fafc',
                border: '1px solid rgba(148, 163, 184, 0.4)',
                borderRadius: '0.5rem',
              }}
            />
          </div>

          <div>
            <NexusButton type="submit" variant="primary" disabled={environment === 'production'}>
              Run Chaos Test
            </NexusButton>
          </div>
        </form>

        {notice !== null ? (
          <div
            role="status"
            aria-live="polite"
            style={{ marginBlockStart: '0.75rem', color: '#7dd3fc' }}
          >
            {notice}
          </div>
        ) : null}
      </NexusCard>

      <NexusCard title={`Chaos Experiment Results (${results.length})`}>
        {results.length === 0 ? (
          <p>No chaos experiments run yet.</p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="chaos-results-caption"
            className="nexus-table-region nexus-responsive-table"
          >
            <table>
              <caption id="chaos-results-caption">
                Injected faults, system responses, recovery latency &amp; resilience scores
              </caption>
              <thead>
                <tr>
                  <th scope="col">Scenario</th>
                  <th scope="col">Target Agent</th>
                  <th scope="col">Injected</th>
                  <th scope="col">Handled</th>
                  <th scope="col">Recovery Time</th>
                  <th scope="col">System Response</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{r.scenario}</th>
                    <td data-label="Target Agent">{r.targetAgentId}</td>
                    <td data-label="Injected">{r.injectedCount}</td>
                    <td data-label="Handled">{r.handledCount}</td>
                    <td data-label="Recovery Time">{r.recoveryTimeMs}ms</td>
                    <td data-label="System Response">{r.systemResponse}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </NexusCard>
    </section>
  );
}
