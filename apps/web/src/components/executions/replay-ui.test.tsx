import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import ExecutionReplayPage from '../../app/executions/[id]/replay/page';

import { type ReplayUiTimeline, formatStepDuration } from './replay-types';
import { ReplayTimeline } from './ReplayTimeline';

describe('Phase 33 Workflow Replay UI unit tests', () => {
  it('renders 9-step failed timeline with expandable input/output/error/stateBefore/stateAfter and checkpoint restart', () => {
    const steps = Array.from({ length: 9 }, (_, idx) => {
      const stepNum = idx + 1;
      const failed = stepNum === 9;
      return {
        stepIndex: stepNum,
        stepId: `step-${stepNum}`,
        stepName: `stage-${stepNum}`,
        agentId: 'execution-agent-1',
        toolId: failed ? 'rollback-deployment' : 'read-logs',
        status: failed ? ('failed' as const) : ('completed' as const),
        durationMs: 120 * stepNum,
        retryCount: failed ? 2 : 0,
        input: { step: stepNum },
        output: failed ? null : { ok: true, step: stepNum },
        error: failed ? 'Downstream timeout at step 9' : null,
        stateBefore: { lastStep: stepNum - 1 },
        stateAfter: {
          lastStep: stepNum,
          ...(failed ? { lastError: 'Downstream timeout at step 9' } : {}),
        },
        createdAt: `2026-12-04T12:0${idx}:00.000Z`,
      };
    });

    const replay: ReplayUiTimeline = {
      executionId: 'exec-9step-fail',
      organizationId: 'org-1',
      workflowVersionId: 'wfv-1',
      status: 'failed',
      deterministic: true,
      modifiesProductionData: false,
      initialState: { incidentId: 'inc-9' },
      finalState: { lastStep: 9, lastError: 'Downstream timeout at step 9' },
      failedStepIndex: 9,
      totalSteps: 9,
      timeline: steps,
    };

    const html = renderToStaticMarkup(<ReplayTimeline replay={replay} expandedStepIndex={9} />);
    expect(html).toContain('Time-Travel Replay — Execution exec-9step-fail');
    expect(html).toContain('Deterministic Read-Only');
    expect(html).toContain('Failure detected at Step #9');
    expect(html).toContain('Step #9: stage-9 [failed]');
    expect(html).toContain('Downstream timeout at step 9');
    expect(html).toContain('State Before Step #9');
    expect(html).toContain('State After Step #9');
    expect(html).toContain('POST /executions/exec-9step-fail/replay/checkpoint');

    const pageHtml = renderToStaticMarkup(<ExecutionReplayPage params={{ id: 'exec-page-1' }} />);
    expect(pageHtml).toContain('Execution exec-page-1');
    expect(formatStepDuration(250)).toBe('250ms');
    expect(formatStepDuration(1500)).toBe('1.50s');
  });
});
