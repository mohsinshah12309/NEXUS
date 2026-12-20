/**
 * @nexus/web - Distributed Trace Route Page
 * Phase 37: Distributed Tracing Setup
 */

import { NexusNavShell } from '../../../components/layout/NexusNavShell';
import type { TraceUiReport } from '../../../components/traces/trace-types';
import {
  type TraceSearchFilterState,
  TraceWaterfall,
} from '../../../components/traces/TraceWaterfall';

export interface TracePageProps {
  readonly params: { readonly id: string };
  readonly report?: TraceUiReport | undefined;
  readonly filters?: TraceSearchFilterState | undefined;
}

export default function TracePage({ params, report, filters }: TracePageProps): JSX.Element {
  const effectiveReport: TraceUiReport = report ?? {
    traceId: params.id,
    executionId: params.id,
    totalDurationMs: 0,
    medianSpanDurationMs: 0,
    anomalyThresholdMultiplier: 2,
    anomalyCount: 0,
    hasErrors: false,
    spanCount: 0,
    spans: [],
    breakdown: {
      llmMs: 0,
      toolMs: 0,
      approvalWaitMs: 0,
      orchestrationMs: 0,
      totalMs: 0,
      llmPct: 0,
      toolPct: 0,
      approvalWaitPct: 0,
      orchestrationPct: 0,
    },
    spanLinks: [],
  };

  return (
    <NexusNavShell currentRoute="traces">
      <TraceWaterfall report={effectiveReport} filters={filters} />
    </NexusNavShell>
  );
}
