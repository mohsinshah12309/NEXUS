/**
 * @nexus/web - Distributed Trace Waterfall UI Types
 * Phase 37: Distributed Tracing Setup
 */

export type TraceUiSpanCategory = 'llm' | 'tool' | 'approval' | 'orchestration';
export type TraceUiSpanGroupBy = 'none' | 'agent' | 'tool' | 'phase';

export interface TraceUiSpanLink {
  readonly sourceSpanId: string;
  readonly sourceSpanName: string;
  readonly linkedTraceId: string;
  readonly linkedSpanId: string;
  readonly relationship: 'approval_to_execution' | 'retry_of' | 'compensation_for' | 'causal';
}

export interface TraceUiDurationBreakdown {
  readonly llmMs: number;
  readonly toolMs: number;
  readonly approvalWaitMs: number;
  readonly orchestrationMs: number;
  readonly totalMs: number;
  readonly llmPct: number;
  readonly toolPct: number;
  readonly approvalWaitPct: number;
  readonly orchestrationPct: number;
}

export interface TraceUiWaterfallSpan {
  readonly spanId: string;
  readonly traceId: string;
  readonly parentSpanId?: string | undefined;
  readonly name: string;
  readonly category: TraceUiSpanCategory;
  readonly durationMs: number;
  readonly status: 'OK' | 'ERROR';
  readonly errorMessage?: string | undefined;
  readonly executionId?: string | undefined;
  readonly agentId?: string | undefined;
  readonly toolId?: string | undefined;
  readonly depth: number;
  readonly offsetMs: number;
  readonly offsetPct: number;
  readonly widthPct: number;
  readonly parallelGroup: number;
  readonly isParallel: boolean;
  readonly isSlowAnomaly: boolean;
  readonly anomalyRatio: number;
  readonly attributes: Readonly<Record<string, string | number | boolean>>;
  readonly inputPayload?: unknown;
  readonly outputPayload?: unknown;
  readonly annotation?: 'approval_point' | 'compensation_point' | undefined;
}

export interface TraceUiReport {
  readonly traceId: string;
  readonly executionId?: string | undefined;
  readonly agentId?: string | undefined;
  readonly organizationId?: string | undefined;
  readonly totalDurationMs: number;
  readonly medianSpanDurationMs: number;
  readonly anomalyThresholdMultiplier: number;
  readonly anomalyCount: number;
  readonly hasErrors: boolean;
  readonly spanCount: number;
  readonly spans: readonly TraceUiWaterfallSpan[];
  readonly breakdown: TraceUiDurationBreakdown;
  readonly spanLinks: readonly TraceUiSpanLink[];
}

export function formatTraceDuration(ms: number): string {
  if (ms < 1000) {
    return `${ms}ms`;
  }
  return `${(ms / 1000).toFixed(2)}s`;
}
