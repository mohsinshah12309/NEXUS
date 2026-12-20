'use client';

/**
 * @nexus/web - Failure Lab Chaos Injection Console (/failure-lab)
 * Phase 54 & Phase 66: Scenario selector, live /api/v1/failure-lab/experiments wiring,
 * recovery results table, resilience score & downloadable PDF report
 */

import { useCallback, useMemo, useState } from 'react';

import {
  CHAOS_SCENARIOS,
  type ChaosEnvironment,
  type ChaosScenario,
  calculateChaosResilienceScore,
} from '@nexus/shared/failure-lab';

import { NexusWebApiClient } from '../../lib/api-client';
import { buildPdfDataHref } from '../../lib/pdf-export';
import { formatApiErrorMessage, useLiveApiSync } from '../../lib/use-live-api-sync';
import { SceneIntro } from '../layout/Studio';
import { readTargetValue } from '../ui/form-helpers';
import { LiveSyncStatusBar } from '../ui/LiveSyncStatusBar';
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
  readonly apiBaseUrl?: string | undefined;
  readonly autoSync?: boolean | undefined;
}

export function FailureLabDashboard({
  organizationName,
  initialResults = [],
  availableAgents = ['triage-agent', 'investigation-agent', 'execution-agent'],
  environment = 'staging',
  apiBaseUrl = '/api/v1',
  autoSync = true,
}: FailureLabDashboardProps): JSX.Element {
  const client = useMemo(() => new NexusWebApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const [scenario, setScenario] = useState<ChaosScenario>('llm_timeout');
  const [probability, setProbability] = useState('0.25');
  const [durationSeconds, setDurationSeconds] = useState('30');
  const [targetAgentId, setTargetAgentId] = useState(availableAgents[0] ?? 'triage-agent');
  const [notice, setNotice] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const fetchExperiments = useCallback(
    async (signal: AbortSignal): Promise<readonly UiChaosExperimentItem[]> => {
      const response = await client.listChaosExperiments(signal);
      return response.items;
    },
    [client]
  );

  const sync = useLiveApiSync<readonly UiChaosExperimentItem[]>({
    initialData: initialResults,
    fetchData: fetchExperiments,
    enabled: autoSync,
  });

  const results = sync.data;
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

  const handleSubmit = async (event: { preventDefault(): void }): Promise<void> => {
    event.preventDefault();
    if (environment === 'production') {
      setErrorBanner(null);
      setNotice('Blocked: chaos injection disabled in production by default.');
      return;
    }
    const prob = Number.parseFloat(probability) || 0.25;
    const dur = Number.parseInt(durationSeconds, 10) || 30;

    setRunning(true);
    setErrorBanner(null);
    setNotice(null);
    try {
      const created = await client.runChaosExperiment({
        targetAgentId,
        scenario,
        environment,
        probability: prob,
        durationSeconds: dur,
      });
      sync.setLiveData((prev) => [created, ...prev]);
      setNotice(
        `Injected ${created.scenario} on ${created.targetAgentId}: ${created.handledCount}/${created.injectedCount} handled.`
      );
    } catch (err: unknown) {
      setErrorBanner(
        `Chaos injection request failed: ${formatApiErrorMessage(err, 'Live API unavailable')}`
      );
    } finally {
      setRunning(false);
    }
  };

  return (
    <section aria-label="Failure Lab Chaos Injection" style={{ display: 'grid', gap: '1.25rem' }}>
      <SceneIntro route="failure-lab">
        <h1>Failure Lab</h1>
        {!organizationName.startsWith('NEXUS ') && <small>{organizationName}</small>}
      </SceneIntro>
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
          <p className="nx-muted">
            Controlled fault injection into agent workflows.{' '}
            <NexusBadge variant={environment === 'production' ? 'danger' : 'success'}>
              Safety Guard: {environment} (Sandbox/Staging Only by Default)
            </NexusBadge>
          </p>
          <div style={{ marginBlockStart: '0.5rem' }}>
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
        </div>

        <NexusCard title="Resilience Score">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <strong className="nx-kpi-value nx-kpi-value-signal">
              {resilienceScorePct.toFixed(1)}%
            </strong>
            <a href={pdfHref} download="nexus-chaos-report.pdf" className="nx-action-link">
              Download Chaos PDF
            </a>
          </div>
        </NexusCard>
      </header>

      <NexusCard title="Configure & Inject Chaos Scenario">
        <form
          onSubmit={(event): void => {
            void handleSubmit(event);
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
              className="nx-input"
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
              className="nx-input"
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
              className="nx-input"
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
              className="nx-input"
            />
          </div>

          <div>
            <NexusButton
              type="submit"
              variant="primary"
              disabled={environment === 'production' || running}
            >
              {running ? 'Running...' : 'Run Chaos Test'}
            </NexusButton>
          </div>
        </form>

        {errorBanner !== null ? (
          <div role="alert" style={{ marginBlockStart: '0.75rem' }}>
            {errorBanner}
          </div>
        ) : null}

        {notice !== null ? (
          <div role="status" aria-live="polite" style={{ marginBlockStart: '0.75rem' }}>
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
