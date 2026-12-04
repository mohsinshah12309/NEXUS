/**
 * @nexus/observability - Distributed Trace Store, Waterfall Builder & Anomaly Detector
 * Phase 37: Distributed Tracing Setup (Waterfall, Span Links, Search, Duration Breakdown, JSON Export, >2x Median Anomaly Flagging)
 */

export type TraceSpanCategory = 'llm' | 'tool' | 'approval' | 'orchestration';

export type SpanLinkRelationship =
  'approval_to_execution' | 'retry_of' | 'compensation_for' | 'causal';

export interface TraceSpanAttributeMap {
  readonly [key: string]: string | number | boolean;
}

export interface SpanLinkRecord {
  readonly linkedTraceId: string;
  readonly linkedSpanId: string;
  readonly relationship: SpanLinkRelationship;
  readonly attributes?: TraceSpanAttributeMap | undefined;
}

export interface RecordedSpanEvent {
  readonly name: string;
  readonly timestampMs: number;
  readonly attributes?: TraceSpanAttributeMap | undefined;
}

export interface RecordedSpanRecord {
  readonly spanId: string;
  readonly traceId: string;
  readonly parentSpanId?: string | undefined;
  readonly name: string;
  readonly category: TraceSpanCategory;
  readonly startTimeMs: number;
  readonly endTimeMs: number;
  readonly durationMs: number;
  readonly status: 'OK' | 'ERROR';
  readonly errorMessage?: string | undefined;
  readonly executionId?: string | undefined;
  readonly agentId?: string | undefined;
  readonly toolId?: string | undefined;
  readonly organizationId?: string | undefined;
  readonly attributes: TraceSpanAttributeMap;
  readonly events: readonly RecordedSpanEvent[];
  readonly links: readonly SpanLinkRecord[];
}

export interface TraceDurationBreakdown {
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

export interface TraceWaterfallNode {
  readonly spanId: string;
  readonly traceId: string;
  readonly parentSpanId?: string | undefined;
  readonly name: string;
  readonly category: TraceSpanCategory;
  readonly startTimeMs: number;
  readonly endTimeMs: number;
  readonly durationMs: number;
  readonly status: 'OK' | 'ERROR';
  readonly errorMessage?: string | undefined;
  readonly executionId?: string | undefined;
  readonly agentId?: string | undefined;
  readonly toolId?: string | undefined;
  readonly organizationId?: string | undefined;
  readonly depth: number;
  readonly offsetMs: number;
  readonly offsetPct: number;
  readonly widthPct: number;
  readonly parallelGroup: number;
  readonly isParallel: boolean;
  readonly isSlowAnomaly: boolean;
  readonly anomalyRatio: number;
  readonly attributes: TraceSpanAttributeMap;
  readonly events: readonly RecordedSpanEvent[];
  readonly links: readonly SpanLinkRecord[];
  readonly children: readonly TraceWaterfallNode[];
}

export interface AnnotatedSpanLink extends SpanLinkRecord {
  readonly sourceSpanId: string;
  readonly sourceSpanName: string;
}

export interface DistributedTraceReport {
  readonly traceId: string;
  readonly executionId?: string | undefined;
  readonly agentId?: string | undefined;
  readonly organizationId?: string | undefined;
  readonly startedAtMs: number;
  readonly endedAtMs: number;
  readonly totalDurationMs: number;
  readonly medianSpanDurationMs: number;
  readonly anomalyThresholdMultiplier: number;
  readonly anomalyCount: number;
  readonly hasErrors: boolean;
  readonly spanCount: number;
  readonly spans: readonly TraceWaterfallNode[];
  readonly roots: readonly TraceWaterfallNode[];
  readonly breakdown: TraceDurationBreakdown;
  readonly spanLinks: readonly AnnotatedSpanLink[];
}

export interface TraceSearchQuery {
  readonly executionId?: string | undefined;
  readonly agentId?: string | undefined;
  readonly error?: string | undefined;
  readonly errorOnly?: boolean | undefined;
  readonly organizationId?: string | undefined;
  readonly spanName?: string | undefined;
  readonly anomalyMultiplier?: number | undefined;
}

export interface ExportedTraceJson {
  readonly format: 'nexus-otel-trace-v1';
  readonly exportedAt: string;
  readonly report: DistributedTraceReport;
  readonly resourceSpans: readonly {
    readonly resource: {
      readonly attributes: readonly {
        readonly key: string;
        readonly value: { readonly stringValue: string };
      }[];
    };
    readonly scopeSpans: readonly {
      readonly scope: { readonly name: string; readonly version: string };
      readonly spans: readonly RecordedSpanRecord[];
    }[];
  }[];
}

export function classifySpanCategory(name: string): TraceSpanCategory {
  const normalized = name.trim().toLowerCase();
  if (normalized.startsWith('llm') || normalized.includes('.llm')) {
    return 'llm';
  }
  if (normalized.startsWith('tool') || normalized.includes('.tool')) {
    return 'tool';
  }
  if (normalized.startsWith('approval') || normalized.includes('.approval')) {
    return 'approval';
  }
  return 'orchestration';
}

export function computeMedianDuration(durations: readonly number[]): number {
  if (durations.length === 0) {
    return 0;
  }
  const sorted = [...durations].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 0;
  }
  const left = sorted[mid - 1] ?? 0;
  const right = sorted[mid] ?? 0;
  return Number(((left + right) / 2).toFixed(2));
}

function roundPct(part: number, total: number): number {
  if (total <= 0) {
    return 0;
  }
  return Number(((part / total) * 100).toFixed(2));
}

function intervalsOverlap(a: RecordedSpanRecord, b: RecordedSpanRecord): boolean {
  if (a.spanId === b.spanId) {
    return false;
  }
  return a.startTimeMs < b.endTimeMs && b.startTimeMs < a.endTimeMs;
}

function computeDepth(
  span: RecordedSpanRecord,
  bySpanId: ReadonlyMap<string, RecordedSpanRecord>,
  visited: Set<string> = new Set()
): number {
  if (span.parentSpanId === undefined || !bySpanId.has(span.parentSpanId)) {
    return 0;
  }
  if (visited.has(span.spanId)) {
    return 0;
  }
  visited.add(span.spanId);
  const parent = bySpanId.get(span.parentSpanId);
  return parent !== undefined ? 1 + computeDepth(parent, bySpanId, visited) : 0;
}

export function buildDistributedTraceReport(
  rawSpans: readonly RecordedSpanRecord[],
  options: { readonly anomalyMultiplier?: number | undefined } = {}
): DistributedTraceReport | undefined {
  if (rawSpans.length === 0) {
    return undefined;
  }

  const multiplier = options.anomalyMultiplier ?? 2;
  const spans = [...rawSpans].sort((a, b) =>
    a.startTimeMs !== b.startTimeMs
      ? a.startTimeMs - b.startTimeMs
      : a.spanId.localeCompare(b.spanId)
  );

  const startedAtMs = Math.min(...spans.map((s) => s.startTimeMs));
  const endedAtMs = Math.max(...spans.map((s) => s.endTimeMs));
  const totalWallMs = Math.max(endedAtMs - startedAtMs, 1);

  const durations = spans.map((s) => Math.max(0, s.durationMs));
  const medianSpanDurationMs = computeMedianDuration(durations);
  const bySpanId = new Map<string, RecordedSpanRecord>(spans.map((s) => [s.spanId, s]));

  let llmMs = 0;
  let toolMs = 0;
  let approvalWaitMs = 0;
  let orchestrationMs = 0;

  for (const span of spans) {
    const dur = Math.max(0, span.durationMs);
    switch (span.category) {
      case 'llm':
        llmMs += dur;
        break;
      case 'tool':
        toolMs += dur;
        break;
      case 'approval':
        approvalWaitMs += dur;
        break;
      case 'orchestration':
        orchestrationMs += dur;
        break;
    }
  }

  const totalCategoryMs = llmMs + toolMs + approvalWaitMs + orchestrationMs;

  const flatNodes = new Map<string, TraceWaterfallNode>();
  const parallelGroupMap = new Map<string, number>();
  let nextParallelGroup = 1;

  for (const span of spans) {
    const overlappingSibling = spans.some(
      (candidate) =>
        candidate.parentSpanId === span.parentSpanId && intervalsOverlap(span, candidate)
    );
    let parallelGroup = 0;
    if (overlappingSibling) {
      const existing = spans.find(
        (candidate) =>
          candidate.parentSpanId === span.parentSpanId &&
          intervalsOverlap(span, candidate) &&
          parallelGroupMap.has(candidate.spanId)
      );
      if (existing !== undefined) {
        parallelGroup = parallelGroupMap.get(existing.spanId) ?? nextParallelGroup;
      } else {
        parallelGroup = nextParallelGroup++;
      }
      parallelGroupMap.set(span.spanId, parallelGroup);
    }

    const offsetMs = Math.max(0, span.startTimeMs - startedAtMs);
    const offsetPct = Number(Math.min(100, (offsetMs / totalWallMs) * 100).toFixed(2));
    const rawWidthPct = (Math.max(0, span.durationMs) / totalWallMs) * 100;
    const widthPct = Number(Math.max(1, Math.min(100 - offsetPct, rawWidthPct)).toFixed(2));
    const anomalyRatio =
      medianSpanDurationMs > 0 ? Number((span.durationMs / medianSpanDurationMs).toFixed(2)) : 0;
    const isSlowAnomaly =
      medianSpanDurationMs > 0 && span.durationMs > medianSpanDurationMs * multiplier;

    flatNodes.set(span.spanId, {
      ...span,
      depth: computeDepth(span, bySpanId),
      offsetMs,
      offsetPct,
      widthPct,
      parallelGroup,
      isParallel: overlappingSibling,
      isSlowAnomaly,
      anomalyRatio,
      children: [],
    });
  }

  const childrenMap = new Map<string, TraceWaterfallNode[]>();
  const rootIds: string[] = [];

  for (const span of spans) {
    if (span.parentSpanId !== undefined && flatNodes.has(span.parentSpanId)) {
      const list = childrenMap.get(span.parentSpanId) ?? [];
      const node = flatNodes.get(span.spanId);
      if (node !== undefined) {
        list.push(node);
      }
      childrenMap.set(span.parentSpanId, list);
    } else {
      rootIds.push(span.spanId);
    }
  }

  const attachChildren = (spanId: string): TraceWaterfallNode => {
    const base = flatNodes.get(spanId);
    if (base === undefined) {
      throw new Error(`Missing span node ${spanId}`);
    }
    const rawChildren = childrenMap.get(spanId) ?? [];
    const resolvedChildren = rawChildren.map((child) => attachChildren(child.spanId));
    return {
      ...base,
      children: resolvedChildren,
    };
  };

  const roots = rootIds.map((id) => attachChildren(id));
  const orderedNodes = spans
    .map((s) => flatNodes.get(s.spanId))
    .filter((node): node is TraceWaterfallNode => node !== undefined);

  const spanLinks: AnnotatedSpanLink[] = [];
  for (const span of spans) {
    for (const link of span.links) {
      spanLinks.push({
        ...link,
        sourceSpanId: span.spanId,
        sourceSpanName: span.name,
      });
    }
  }

  const first = spans[0];
  const executionId = spans.find((s) => s.executionId !== undefined)?.executionId;
  const agentId = spans.find((s) => s.agentId !== undefined)?.agentId;
  const organizationId = spans.find((s) => s.organizationId !== undefined)?.organizationId;

  return {
    traceId: first?.traceId ?? 'unknown',
    ...(executionId !== undefined ? { executionId } : {}),
    ...(agentId !== undefined ? { agentId } : {}),
    ...(organizationId !== undefined ? { organizationId } : {}),
    startedAtMs,
    endedAtMs,
    totalDurationMs: Math.max(0, endedAtMs - startedAtMs),
    medianSpanDurationMs,
    anomalyThresholdMultiplier: multiplier,
    anomalyCount: orderedNodes.filter((n) => n.isSlowAnomaly).length,
    hasErrors: spans.some((s) => s.status === 'ERROR'),
    spanCount: spans.length,
    spans: orderedNodes,
    roots,
    breakdown: {
      llmMs,
      toolMs,
      approvalWaitMs,
      orchestrationMs,
      totalMs: totalCategoryMs,
      llmPct: roundPct(llmMs, totalCategoryMs),
      toolPct: roundPct(toolMs, totalCategoryMs),
      approvalWaitPct: roundPct(approvalWaitMs, totalCategoryMs),
      orchestrationPct: roundPct(orchestrationMs, totalCategoryMs),
    },
    spanLinks,
  };
}

export class TraceStore {
  private readonly spansByTrace = new Map<string, RecordedSpanRecord[]>();

  recordSpan(input: RecordedSpanRecord): RecordedSpanRecord {
    const existing = this.spansByTrace.get(input.traceId) ?? [];
    const updated = existing.filter((s) => s.spanId !== input.spanId);
    updated.push(input);
    this.spansByTrace.set(input.traceId, updated);
    return input;
  }

  linkSpans(input: {
    readonly sourceTraceId: string;
    readonly sourceSpanId: string;
    readonly targetTraceId: string;
    readonly targetSpanId: string;
    readonly relationship: SpanLinkRelationship;
    readonly attributes?: TraceSpanAttributeMap | undefined;
  }): boolean {
    const spans = this.spansByTrace.get(input.sourceTraceId);
    if (spans === undefined) {
      return false;
    }
    const index = spans.findIndex((s) => s.spanId === input.sourceSpanId);
    if (index === -1) {
      return false;
    }
    const current = spans[index];
    if (current === undefined) {
      return false;
    }
    const link: SpanLinkRecord = {
      linkedTraceId: input.targetTraceId,
      linkedSpanId: input.targetSpanId,
      relationship: input.relationship,
      ...(input.attributes !== undefined ? { attributes: input.attributes } : {}),
    };
    spans[index] = {
      ...current,
      links: [...current.links, link],
    };
    return true;
  }

  linkApprovalToExecution(input: {
    readonly approvalTraceId: string;
    readonly approvalSpanId: string;
    readonly executionTraceId: string;
    readonly executionSpanId: string;
  }): boolean {
    return this.linkSpans({
      sourceTraceId: input.approvalTraceId,
      sourceSpanId: input.approvalSpanId,
      targetTraceId: input.executionTraceId,
      targetSpanId: input.executionSpanId,
      relationship: 'approval_to_execution',
    });
  }

  getSpansByTraceId(traceId: string, organizationId?: string): RecordedSpanRecord[] {
    const spans = this.spansByTrace.get(traceId) ?? [];
    if (organizationId === undefined) {
      return [...spans];
    }
    return spans.filter((s) => s.organizationId === organizationId);
  }

  getSpansByExecutionId(executionId: string, organizationId?: string): RecordedSpanRecord[] {
    const matched: RecordedSpanRecord[] = [];
    for (const spans of this.spansByTrace.values()) {
      for (const span of spans) {
        if (
          span.executionId === executionId &&
          (organizationId === undefined || span.organizationId === organizationId)
        ) {
          matched.push(span);
        }
      }
    }
    return matched;
  }

  getTraceReport(
    traceIdOrExecutionId: string,
    options: {
      readonly anomalyMultiplier?: number | undefined;
      readonly organizationId?: string | undefined;
    } = {}
  ): DistributedTraceReport | undefined {
    const byTrace = this.getSpansByTraceId(traceIdOrExecutionId, options.organizationId);
    const targetSpans =
      byTrace.length > 0
        ? byTrace
        : this.getSpansByExecutionId(traceIdOrExecutionId, options.organizationId);
    return buildDistributedTraceReport(targetSpans, {
      anomalyMultiplier: options.anomalyMultiplier,
    });
  }

  searchTraces(query: TraceSearchQuery): DistributedTraceReport[] {
    const reports: DistributedTraceReport[] = [];
    const errorNeedle = query.error?.trim().toLowerCase();
    const spanNameNeedle = query.spanName?.trim().toLowerCase();

    for (const spans of this.spansByTrace.values()) {
      const scoped =
        query.organizationId !== undefined
          ? spans.filter((s) => s.organizationId === query.organizationId)
          : spans;
      if (scoped.length === 0) {
        continue;
      }

      if (
        query.executionId !== undefined &&
        !scoped.some((s) => s.executionId === query.executionId)
      ) {
        continue;
      }

      if (query.agentId !== undefined && !scoped.some((s) => s.agentId === query.agentId)) {
        continue;
      }

      if (query.errorOnly === true && !scoped.some((s) => s.status === 'ERROR')) {
        continue;
      }

      if (errorNeedle !== undefined && errorNeedle.length > 0) {
        const hasErrorMatch = scoped.some(
          (s) =>
            s.status === 'ERROR' &&
            (s.errorMessage?.toLowerCase().includes(errorNeedle) === true ||
              s.name.toLowerCase().includes(errorNeedle))
        );
        if (!hasErrorMatch) {
          continue;
        }
      }

      if (spanNameNeedle !== undefined && spanNameNeedle.length > 0) {
        if (!scoped.some((s) => s.name.toLowerCase().includes(spanNameNeedle))) {
          continue;
        }
      }

      const report = buildDistributedTraceReport(scoped, {
        anomalyMultiplier: query.anomalyMultiplier,
      });
      if (report !== undefined) {
        reports.push(report);
      }
    }

    return reports.sort((a, b) => b.startedAtMs - a.startedAtMs);
  }

  exportTraceJson(
    traceIdOrExecutionId: string,
    options: {
      readonly anomalyMultiplier?: number | undefined;
      readonly organizationId?: string | undefined;
    } = {}
  ): ExportedTraceJson | undefined {
    const byTrace = this.getSpansByTraceId(traceIdOrExecutionId, options.organizationId);
    const spans =
      byTrace.length > 0
        ? byTrace
        : this.getSpansByExecutionId(traceIdOrExecutionId, options.organizationId);
    const report = buildDistributedTraceReport(spans, {
      anomalyMultiplier: options.anomalyMultiplier,
    });
    if (report === undefined) {
      return undefined;
    }

    return {
      format: 'nexus-otel-trace-v1',
      exportedAt: new Date().toISOString(),
      report,
      resourceSpans: [
        {
          resource: {
            attributes: [
              { key: 'service.name', value: { stringValue: 'nexus-api' } },
              ...(report.organizationId !== undefined
                ? [{ key: 'nexus.organization.id', value: { stringValue: report.organizationId } }]
                : []),
            ],
          },
          scopeSpans: [
            {
              scope: { name: 'nexus-tracer', version: '1.0.0' },
              spans,
            },
          ],
        },
      ],
    };
  }

  clear(): void {
    this.spansByTrace.clear();
  }
}

const globalTraceStore = new TraceStore();

export function getGlobalTraceStore(): TraceStore {
  return globalTraceStore;
}

export function resetGlobalTraceStore(): void {
  globalTraceStore.clear();
}
