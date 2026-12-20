import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import TracePage from '../../app/traces/[id]/view';

import { formatTraceDuration, type TraceUiReport } from './trace-types';
import { TraceWaterfall } from './TraceWaterfall';

describe('Phase 37 Distributed Tracing Waterfall UI unit tests', () => {
  it('renders sequential & parallel waterfall spans, span links, search form, duration breakdown, JSON export & >2x slow span alert', () => {
    const report: TraceUiReport = {
      traceId: 'trace-ui-123',
      executionId: 'exec-ui-123',
      agentId: 'agent-triage',
      organizationId: 'org-1',
      totalDurationMs: 1140,
      medianSpanDurationMs: 120,
      anomalyThresholdMultiplier: 2,
      anomalyCount: 1,
      hasErrors: false,
      spanCount: 4,
      breakdown: {
        llmMs: 800,
        toolMs: 220,
        approvalWaitMs: 120,
        orchestrationMs: 100,
        totalMs: 1240,
        llmPct: 64.52,
        toolPct: 17.74,
        approvalWaitPct: 9.68,
        orchestrationPct: 8.06,
      },
      spanLinks: [
        {
          sourceSpanId: 'span-approval',
          sourceSpanName: 'approval.wait',
          linkedTraceId: 'trace-ui-123',
          linkedSpanId: 'span-root',
          relationship: 'approval_to_execution',
        },
      ],
      spans: [
        {
          spanId: 'span-root',
          traceId: 'trace-ui-123',
          name: 'workflow.start',
          category: 'orchestration',
          durationMs: 100,
          status: 'OK',
          executionId: 'exec-ui-123',
          agentId: 'agent-triage',
          depth: 0,
          offsetMs: 0,
          offsetPct: 0,
          widthPct: 8.77,
          parallelGroup: 0,
          isParallel: false,
          isSlowAnomaly: false,
          anomalyRatio: 0.83,
          attributes: {},
        },
        {
          spanId: 'span-tool-a',
          traceId: 'trace-ui-123',
          parentSpanId: 'span-root',
          name: 'tool.call',
          category: 'tool',
          durationMs: 120,
          status: 'OK',
          executionId: 'exec-ui-123',
          agentId: 'agent-triage',
          toolId: 'read-logs',
          depth: 1,
          offsetMs: 100,
          offsetPct: 8.77,
          widthPct: 10.53,
          parallelGroup: 1,
          isParallel: true,
          isSlowAnomaly: false,
          anomalyRatio: 1,
          attributes: {},
        },
        {
          spanId: 'span-llm',
          traceId: 'trace-ui-123',
          parentSpanId: 'span-root',
          name: 'llm.call',
          category: 'llm',
          durationMs: 800,
          status: 'OK',
          executionId: 'exec-ui-123',
          agentId: 'agent-triage',
          depth: 1,
          offsetMs: 220,
          offsetPct: 19.3,
          widthPct: 70.18,
          parallelGroup: 0,
          isParallel: false,
          isSlowAnomaly: true,
          anomalyRatio: 6.67,
          attributes: {},
        },
        {
          spanId: 'span-approval',
          traceId: 'trace-ui-123',
          parentSpanId: 'span-root',
          name: 'approval.wait',
          category: 'approval',
          durationMs: 120,
          status: 'OK',
          executionId: 'exec-ui-123',
          agentId: 'agent-exec',
          depth: 1,
          offsetMs: 1020,
          offsetPct: 89.47,
          widthPct: 10.53,
          parallelGroup: 0,
          isParallel: false,
          isSlowAnomaly: false,
          anomalyRatio: 1,
          attributes: {},
        },
      ],
    };

    const html = renderToStaticMarkup(<TraceWaterfall report={report} />);
    expect(html).toContain('<h1>Trace Inspector</h1><small>exec-ui-123</small>');
    expect(html).toContain('Slow Span Anomaly Detected: 1 span(s) exceeded 2x median duration');
    expect(html).toContain('Parallel Group #1');
    expect(html).toContain('Slow Anomaly (6.67x median)');
    expect(html).toContain('approval.wait (span-approval) → span-root [approval_to_execution]');
    expect(html).toContain('Export Trace JSON');
    expect(html).toContain('64.52%');

    const pageHtml = renderToStaticMarkup(<TracePage params={{ id: 'trace-page-1' }} />);
    expect(pageHtml).toContain('Skip to main content');
    expect(pageHtml).toContain('aria-current="page"');
    expect(formatTraceDuration(1250)).toBe('1.25s');

    const enhancedHtml = renderToStaticMarkup(
      <TraceWaterfall
        report={report}
        groupBy="agent"
        selectedSpanId="span-llm"
        compareReport={{
          ...report,
          traceId: 'trace-baseline-999',
          executionId: 'exec-baseline-999',
          totalDurationMs: 900,
          spanCount: 3,
          anomalyCount: 0,
        }}
      />
    );
    expect(enhancedHtml).toContain('Agent: agent-triage');
    expect(enhancedHtml).toContain('Annotation: Approval Point');
    expect(enhancedHtml).toContain('Span Inspector: llm.call');
    expect(enhancedHtml).toContain('Side-by-Side Compare: exec-ui-123 vs exec-baseline-999');
    expect(enhancedHtml).toContain('240ms');
  });
});
