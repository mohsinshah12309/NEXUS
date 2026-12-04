'use client';

/**
 * @nexus/web - Workflow Replay & Time-Travel Debugging Timeline Component
 * Phase 33: Expandable Timeline Steps, State Diff Inspection & Checkpoint Restart
 */

import { type ReplayUiStep, type ReplayUiTimeline, formatStepDuration } from './replay-types';

export interface ReplayTimelineProps {
  readonly replay: ReplayUiTimeline;
  readonly expandedStepIndex?: number | undefined;
  readonly onRestartFromCheckpoint?: ((step: ReplayUiStep) => void) | undefined;
}

export function ReplayTimeline({
  replay,
  expandedStepIndex,
  onRestartFromCheckpoint,
}: ReplayTimelineProps): JSX.Element {
  const defaultExpanded = expandedStepIndex ?? replay.failedStepIndex ?? 1;

  return (
    <section aria-label="Workflow Time-Travel Replay">
      <header>
        <h1>Time-Travel Replay — Execution {replay.executionId}</h1>
        <p>
          Mode: Deterministic Read-Only (No external tool calls; production data unmodified) |
          Status: {replay.status} | Steps: {replay.totalSteps}
        </p>
        {replay.failedStepIndex !== null ? (
          <p role="alert">Failure detected at Step #{replay.failedStepIndex}</p>
        ) : null}
      </header>

      <section aria-label="Initial Execution State">
        <h2>Initial State</h2>
        <pre>{JSON.stringify(replay.initialState, null, 2)}</pre>
      </section>

      <ol aria-label="Execution Replay Timeline">
        {replay.timeline.map((step) => {
          const isExpanded = step.stepIndex === defaultExpanded;
          return (
            <li key={step.stepId} data-step-index={step.stepIndex} data-step-status={step.status}>
              <details open={isExpanded}>
                <summary>
                  Step #{step.stepIndex}: {step.stepName} [{step.status}] (
                  {formatStepDuration(step.durationMs)}) — Agent {step.agentId}
                  {step.toolId !== null ? ` · Tool ${step.toolId}` : ''}
                </summary>

                <div>
                  <p>
                    Retries: {step.retryCount} · Recorded: {step.createdAt}
                  </p>
                  {step.error !== null ? (
                    <div role="status">
                      <strong>Error:</strong> {step.error}
                    </div>
                  ) : null}

                  <div>
                    <h3>Input</h3>
                    <pre>{JSON.stringify(step.input, null, 2)}</pre>
                  </div>

                  <div>
                    <h3>Output</h3>
                    <pre>{JSON.stringify(step.output, null, 2)}</pre>
                  </div>

                  <div>
                    <h3>State Before Step #{step.stepIndex}</h3>
                    <pre>{JSON.stringify(step.stateBefore, null, 2)}</pre>
                  </div>

                  <div>
                    <h3>State After Step #{step.stepIndex}</h3>
                    <pre>{JSON.stringify(step.stateAfter, null, 2)}</pre>
                  </div>

                  {onRestartFromCheckpoint !== undefined ? (
                    <button
                      type="button"
                      onClick={(): void => {
                        onRestartFromCheckpoint(step);
                      }}
                    >
                      Start New Execution From Step #{step.stepIndex} Checkpoint
                    </button>
                  ) : (
                    <span>
                      Checkpoint Ready: POST /executions/{replay.executionId}/replay/checkpoint
                    </span>
                  )}
                </div>
              </details>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
