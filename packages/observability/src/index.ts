/**
 * @nexus/observability - OpenTelemetry Tracing & Metrics
 * Phase 6 & Phase 13: Propagates agent identity into every OpenTelemetry trace span
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';

import { SpanStatusCode, context as otelContext, propagation, trace } from '@opentelemetry/api';

import { redactSensitive, redactSensitiveText } from '@nexus/shared';
import type {
  AgentCredentialId,
  AgentId,
  ExecutionId,
  OrganizationId,
  ToolId,
  WorkflowId,
  WorkflowVersionId,
} from '@nexus/shared';

import { NEXUS_TRACER_NAME } from './telemetry';
import {
  type RecordedSpanEvent,
  type RecordedSpanRecord,
  type SpanLinkRecord,
  type TraceStore,
  classifySpanCategory,
  getGlobalTraceStore,
} from './trace-store';

export * from './telemetry';
export * from './trace-store';

export const NEXUS_SPAN_NAMES = [
  'workflow.start',
  'agent.invoke',
  'tool.call',
  'llm.call',
  'approval.wait',
  'execution.complete',
] as const;

export type NexusSpanName = (typeof NEXUS_SPAN_NAMES)[number];

export const NEXUS_SPAN_EVENTS = ['retry', 'approve', 'reject', 'compensate'] as const;

export type NexusSpanEvent = (typeof NEXUS_SPAN_EVENTS)[number];

export const TRACEPARENT_HEADER = 'traceparent';
export const TRACESTATE_HEADER = 'tracestate';

export interface TraceSpanContext {
  readonly executionId?: ExecutionId | string | undefined;
  readonly agentId?: AgentId | string | undefined;
  readonly workflowId?: WorkflowId | string | undefined;
  readonly workflowVersionId?: WorkflowVersionId | string | undefined;
  readonly organizationId?: OrganizationId | string | undefined;
  readonly toolId?: ToolId | string | undefined;
  readonly credentialId?: AgentCredentialId | string | undefined;
  readonly actorType?: 'agent' | 'user' | undefined;
  readonly riskLevel?: 'low' | 'medium' | 'high' | 'critical' | undefined;
  readonly tokensInput?: number | undefined;
  readonly tokensOutput?: number | undefined;
  readonly traceparent?: string | undefined;
}

export type SpanAttributes = Readonly<Record<string, string | number | boolean>>;

export interface TraceSpan {
  readonly id: string;
  readonly traceId: string;
  readonly name: string;
  readonly durationMs: number;
  readonly context?: TraceSpanContext | undefined;
  readonly attributes: SpanAttributes;
  readonly traceparent?: string | undefined;
}

export function buildCanonicalSpanAttributes(context?: TraceSpanContext): SpanAttributes {
  const attributes: Record<string, string | number | boolean> = {};
  if (context?.executionId !== undefined) {
    attributes['executionId'] = context.executionId;
    attributes['nexus.execution.id'] = context.executionId;
  }
  if (context?.agentId !== undefined) {
    attributes['agentId'] = context.agentId;
    attributes['nexus.agent.id'] = context.agentId;
  }
  if (context?.toolId !== undefined) {
    attributes['toolId'] = context.toolId;
    attributes['nexus.tool.id'] = context.toolId;
  }
  if (context?.organizationId !== undefined) {
    attributes['organizationId'] = context.organizationId;
    attributes['nexus.organization.id'] = context.organizationId;
  }
  if (context?.riskLevel !== undefined) {
    attributes['riskLevel'] = context.riskLevel;
  }
  if (context?.tokensInput !== undefined) {
    attributes['tokens.input'] = context.tokensInput;
  }
  if (context?.tokensOutput !== undefined) {
    attributes['tokens.output'] = context.tokensOutput;
  }
  if (context?.credentialId !== undefined) {
    attributes['nexus.agent.credential_id'] = context.credentialId;
  }
  if (context?.actorType !== undefined) {
    attributes['nexus.actor.type'] = context.actorType;
  }
  return attributes;
}

const W3C_TRACEPARENT_REGEX = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;

export function parseTraceparentHeader(value: string | undefined):
  | {
      readonly traceId: string;
      readonly spanId: string;
      readonly traceFlags: number;
    }
  | undefined {
  if (value === undefined) {
    return undefined;
  }
  const match = W3C_TRACEPARENT_REGEX.exec(value.trim());
  const traceId = match?.[1];
  const spanId = match?.[2];
  if (
    traceId === undefined ||
    spanId === undefined ||
    /^0+$/.test(traceId) ||
    /^0+$/.test(spanId)
  ) {
    return undefined;
  }
  return {
    traceId: traceId.toLowerCase(),
    spanId: spanId.toLowerCase(),
    traceFlags: Number.parseInt(match?.[3] ?? '01', 16),
  };
}

export function formatTraceparent(traceId: string, spanId: string, sampled = true): string {
  const safeTrace = traceId
    .replace(/[^0-9a-f]/gi, '')
    .padStart(32, '0')
    .slice(0, 32)
    .toLowerCase();
  const safeSpan = spanId
    .replace(/[^0-9a-f]/gi, '')
    .padStart(16, '0')
    .slice(0, 16)
    .toLowerCase();
  return `00-${safeTrace}-${safeSpan}-${sampled ? '01' : '00'}`;
}

export function injectW3CTraceHeaders(
  target: Record<string, string> = {},
  fallbackTraceparent?: string
): Record<string, string> {
  fallbackTraceparent ??= nexusContextStorage.getStore()?.traceparent;
  const carrier: Record<string, string> = { ...target };
  propagation.inject(otelContext.active(), carrier);

  if (carrier[TRACEPARENT_HEADER] === undefined) {
    const activeSpan = trace.getActiveSpan();
    if (activeSpan !== undefined) {
      const ctx = activeSpan.spanContext();
      if (
        ctx.traceId.length === 32 &&
        ctx.spanId.length === 16 &&
        !/^0+$/.test(ctx.traceId) &&
        !/^0+$/.test(ctx.spanId)
      ) {
        carrier[TRACEPARENT_HEADER] = formatTraceparent(ctx.traceId, ctx.spanId);
      }
    }
  }

  if (carrier[TRACEPARENT_HEADER] === undefined && fallbackTraceparent !== undefined) {
    const parsed = parseTraceparentHeader(fallbackTraceparent);
    if (parsed !== undefined) {
      carrier[TRACEPARENT_HEADER] = formatTraceparent(
        parsed.traceId,
        parsed.spanId,
        (parsed.traceFlags & 1) === 1
      );
    }
  }

  if (carrier[TRACEPARENT_HEADER] === undefined) {
    const rawHex = crypto.randomBytes(24).toString('hex');
    carrier[TRACEPARENT_HEADER] = formatTraceparent(rawHex.slice(0, 32), rawHex.slice(32, 48));
  }

  return carrier;
}

export function extractW3CTraceparentFromHeaders(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>
): string | undefined {
  const raw = headers[TRACEPARENT_HEADER] ?? headers['Traceparent'];
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  const parsed = parseTraceparentHeader(candidate);
  return parsed !== undefined
    ? formatTraceparent(parsed.traceId, parsed.spanId, (parsed.traceFlags & 1) === 1)
    : undefined;
}

function buildAttributes(context?: TraceSpanContext): SpanAttributes {
  const attributes: Record<string, string | number | boolean> = {};
  if (context?.organizationId !== undefined) {
    attributes['nexus.organization.id'] = context.organizationId;
  }
  if (context?.agentId !== undefined) {
    attributes['nexus.agent.id'] = context.agentId;
  }
  if (context?.credentialId !== undefined) {
    attributes['nexus.agent.credential_id'] = context.credentialId;
  }
  if (context?.executionId !== undefined) {
    attributes['nexus.execution.id'] = context.executionId;
  }
  if (context?.toolId !== undefined) {
    attributes['nexus.tool.id'] = context.toolId;
  }
  if (context?.actorType !== undefined) {
    attributes['nexus.actor.type'] = context.actorType;
  }
  return attributes;
}

export interface ActiveNexusSpanHandle {
  readonly spanId: string;
  readonly traceId: string;
  readonly traceparent: string;
  addEvent(event: NexusSpanEvent | string, attributes?: SpanAttributes): void;
  setAttributes(attributes: SpanAttributes): void;
  addLink(link: SpanLinkRecord): void;
}

const nexusContextStorage = new AsyncLocalStorage<TraceSpanContext>();

export class Observability {
  private readonly tracer = trace.getTracer(NEXUS_TRACER_NAME);
  private readonly contextStorage = nexusContextStorage;
  private readonly traceStore: TraceStore;

  constructor(options: { readonly traceStore?: TraceStore | undefined } = {}) {
    this.traceStore = options.traceStore ?? getGlobalTraceStore();
  }

  getTraceStore(): TraceStore {
    return this.traceStore;
  }

  getTracerName(): string {
    return NEXUS_TRACER_NAME;
  }

  getActiveContext(): TraceSpanContext | undefined {
    return this.contextStorage.getStore();
  }

  private mergeWithActiveContext(context?: TraceSpanContext): TraceSpanContext | undefined {
    const active = this.contextStorage.getStore();
    if (active === undefined && context === undefined) {
      return undefined;
    }

    return {
      ...active,
      ...context,
    };
  }

  createSpan(name: string, context?: TraceSpanContext, durationMs = 0): TraceSpan {
    const mergedContext = this.mergeWithActiveContext(context);
    const attributes = buildAttributes(mergedContext);

    const otelSpan = this.tracer.startSpan(redactSensitiveText(name), { attributes });
    const spanContext = otelSpan.spanContext();
    otelSpan.setStatus({ code: SpanStatusCode.OK });
    otelSpan.end();

    const fallbackTraceId = crypto.randomBytes(16).toString('hex');
    const fallbackSpanId = fallbackTraceId.slice(0, 16);
    const resolvedSpanId =
      spanContext.spanId.length > 0 && !/^0+$/.test(spanContext.spanId)
        ? spanContext.spanId
        : fallbackSpanId;
    const resolvedTraceId =
      parseTraceparentHeader(mergedContext?.traceparent)?.traceId ??
      (spanContext.traceId.length > 0 && !/^0+$/.test(spanContext.traceId)
        ? spanContext.traceId
        : fallbackTraceId);
    const now = Date.now();
    const record: TraceSpan = {
      id: resolvedSpanId,
      traceId: resolvedTraceId,
      name,
      durationMs,
      context: mergedContext,
      attributes,
    };

    const recorded: RecordedSpanRecord = {
      spanId: resolvedSpanId,
      traceId: resolvedTraceId,
      ...(parseTraceparentHeader(mergedContext?.traceparent)?.spanId !== undefined
        ? { parentSpanId: parseTraceparentHeader(mergedContext?.traceparent)?.spanId }
        : {}),
      name,
      category: classifySpanCategory(name),
      startTimeMs: now,
      endTimeMs: now + Math.max(0, durationMs),
      durationMs: Math.max(0, durationMs),
      status: 'OK',
      ...(mergedContext?.executionId !== undefined
        ? { executionId: mergedContext.executionId }
        : {}),
      ...(mergedContext?.agentId !== undefined ? { agentId: mergedContext.agentId } : {}),
      ...(mergedContext?.toolId !== undefined ? { toolId: mergedContext.toolId } : {}),
      ...(mergedContext?.organizationId !== undefined
        ? { organizationId: mergedContext.organizationId }
        : {}),
      attributes,
      events: [],
      links: [],
    };
    this.traceStore.recordSpan(recorded);

    return record;
  }

  async withAgentContext<TResult>(
    agentContext: TraceSpanContext,
    fn: () => Promise<TResult> | TResult
  ): Promise<TResult> {
    const merged = this.mergeWithActiveContext(agentContext) ?? agentContext;
    return this.contextStorage.run(merged, async () => fn());
  }

  async withAgentSpan<TResult>(
    name: string,
    agentContext: TraceSpanContext,
    fn: (spanContext: TraceSpanContext) => Promise<TResult> | TResult
  ): Promise<{ readonly result: TResult; readonly span: TraceSpan }> {
    return this.withExecutionSpan(name, agentContext, () =>
      fn(this.getActiveContext() ?? agentContext)
    );
  }

  /**
   * Execute work within a canonical OpenTelemetry span (`workflow.start`, `agent.invoke`,
   * `tool.call`, `llm.call`, `approval.wait`, `execution.complete`), propagating incoming W3C
   * traceparent headers and emitting standard Phase 36 attributes & events (`retry`, `approve`, `reject`, `compensate`).
   */
  async withExecutionSpan<TResult>(
    name: NexusSpanName | string,
    agentContext: TraceSpanContext,
    fn: (span: ActiveNexusSpanHandle) => Promise<TResult> | TResult,
    extraHeaders?: Readonly<Record<string, string | readonly string[] | undefined>>
  ): Promise<{ readonly result: TResult; readonly span: TraceSpan }> {
    const incomingTraceparent =
      agentContext.traceparent ??
      (extraHeaders !== undefined ? extractW3CTraceparentFromHeaders(extraHeaders) : undefined) ??
      this.contextStorage.getStore()?.traceparent;

    const merged = this.mergeWithActiveContext({
      ...agentContext,
      ...(incomingTraceparent !== undefined ? { traceparent: incomingTraceparent } : {}),
    }) ?? {
      ...agentContext,
      ...(incomingTraceparent !== undefined ? { traceparent: incomingTraceparent } : {}),
    };

    const startedAt = Date.now();
    const carrier: Record<string, string> = {};
    if (incomingTraceparent !== undefined) {
      carrier[TRACEPARENT_HEADER] = incomingTraceparent;
    }
    const parentOtelCtx =
      incomingTraceparent !== undefined
        ? propagation.extract(otelContext.active(), carrier)
        : otelContext.active();

    return this.contextStorage.run(merged, async () => {
      const attributes = redactSensitive(buildCanonicalSpanAttributes(merged)) as SpanAttributes;
      const otelSpan = this.tracer.startSpan(
        redactSensitiveText(name),
        { attributes },
        parentOtelCtx
      );
      const activeOtelCtx = trace.setSpan(parentOtelCtx, otelSpan);

      return otelContext.with(activeOtelCtx, async () => {
        const rawCtx = otelSpan.spanContext();
        const fallbackId = crypto.randomBytes(16).toString('hex');
        const parsedParent = parseTraceparentHeader(incomingTraceparent);
        const resolvedTraceId =
          parsedParent?.traceId ??
          (rawCtx.traceId.length === 32 && !/^0+$/.test(rawCtx.traceId)
            ? rawCtx.traceId
            : fallbackId);
        const resolvedSpanId =
          rawCtx.spanId.length === 16 && !/^0+$/.test(rawCtx.spanId)
            ? rawCtx.spanId
            : fallbackId.slice(0, 16);
        const traceparent = formatTraceparent(
          resolvedTraceId,
          resolvedSpanId,
          ((parsedParent?.traceFlags ?? rawCtx.traceFlags) & 1) === 1
        );
        const recordedEvents: RecordedSpanEvent[] = [];
        const recordedLinks: SpanLinkRecord[] = [];
        const dynamicAttributes: Record<string, string | number | boolean> = { ...attributes };

        const handle: ActiveNexusSpanHandle = {
          spanId: resolvedSpanId,
          traceId: resolvedTraceId,
          traceparent,
          addEvent: (event, eventAttrs): void => {
            event = redactSensitiveText(event);
            eventAttrs =
              eventAttrs === undefined
                ? undefined
                : (redactSensitive(eventAttrs) as SpanAttributes);
            otelSpan.addEvent(event, eventAttrs);
            recordedEvents.push({
              name: event,
              timestampMs: Date.now(),
              ...(eventAttrs !== undefined ? { attributes: eventAttrs } : {}),
            });
          },
          setAttributes: (extraAttrs): void => {
            extraAttrs = redactSensitive(extraAttrs) as SpanAttributes;
            otelSpan.setAttributes(extraAttrs);
            Object.assign(dynamicAttributes, extraAttrs);
          },
          addLink: (link): void => {
            recordedLinks.push(redactSensitive(link) as SpanLinkRecord);
          },
        };

        try {
          const result = await this.contextStorage.run({ ...merged, traceparent }, () =>
            fn(handle)
          );
          const endedAt = Date.now();
          const durationMs = Math.max(0, endedAt - startedAt);
          otelSpan.setStatus({ code: SpanStatusCode.OK });
          otelSpan.end();

          this.traceStore.recordSpan({
            spanId: resolvedSpanId,
            traceId: resolvedTraceId,
            ...(parsedParent?.spanId !== undefined ? { parentSpanId: parsedParent.spanId } : {}),
            name: redactSensitiveText(name),
            category: classifySpanCategory(name),
            startTimeMs: startedAt,
            endTimeMs: endedAt,
            durationMs,
            status: 'OK',
            ...(merged.executionId !== undefined ? { executionId: merged.executionId } : {}),
            ...(merged.agentId !== undefined ? { agentId: merged.agentId } : {}),
            ...(merged.toolId !== undefined ? { toolId: merged.toolId } : {}),
            ...(merged.organizationId !== undefined
              ? { organizationId: merged.organizationId }
              : {}),
            attributes: dynamicAttributes,
            events: recordedEvents,
            links: recordedLinks,
          });

          return {
            result,
            span: {
              id: resolvedSpanId,
              traceId: resolvedTraceId,
              name,
              durationMs,
              context: merged,
              attributes: dynamicAttributes,
              traceparent,
            },
          };
        } catch (error: unknown) {
          const endedAt = Date.now();
          const durationMs = Math.max(0, endedAt - startedAt);
          const message = redactSensitiveText(
            error instanceof Error ? error.message : String(error)
          );
          this.traceStore.recordSpan({
            spanId: resolvedSpanId,
            traceId: resolvedTraceId,
            ...(parsedParent?.spanId !== undefined ? { parentSpanId: parsedParent.spanId } : {}),
            name: redactSensitiveText(name),
            category: classifySpanCategory(name),
            startTimeMs: startedAt,
            endTimeMs: endedAt,
            durationMs,
            status: 'ERROR',
            errorMessage: message,
            ...(merged.executionId !== undefined ? { executionId: merged.executionId } : {}),
            ...(merged.agentId !== undefined ? { agentId: merged.agentId } : {}),
            ...(merged.toolId !== undefined ? { toolId: merged.toolId } : {}),
            ...(merged.organizationId !== undefined
              ? { organizationId: merged.organizationId }
              : {}),
            attributes: dynamicAttributes,
            events: recordedEvents,
            links: recordedLinks,
          });
          otelSpan.recordException(new Error(message));
          otelSpan.setStatus({ code: SpanStatusCode.ERROR, message });
          otelSpan.end();
          throw error;
        }
      });
    });
  }
}
