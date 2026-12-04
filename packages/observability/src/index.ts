/**
 * @nexus/observability - OpenTelemetry Tracing & Metrics
 * Phase 6 & Phase 13: Propagates agent identity into every OpenTelemetry trace span
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';

import { SpanStatusCode, trace } from '@opentelemetry/api';

import type {
  AgentCredentialId,
  AgentId,
  ExecutionId,
  OrganizationId,
  ToolId,
  WorkflowId,
  WorkflowVersionId,
} from '@nexus/shared';

export interface TraceSpanContext {
  readonly executionId?: ExecutionId | string | undefined;
  readonly agentId?: AgentId | string | undefined;
  readonly workflowId?: WorkflowId | string | undefined;
  readonly workflowVersionId?: WorkflowVersionId | string | undefined;
  readonly organizationId?: OrganizationId | string | undefined;
  readonly toolId?: ToolId | string | undefined;
  readonly credentialId?: AgentCredentialId | string | undefined;
  readonly actorType?: 'agent' | 'user' | undefined;
}

export type SpanAttributes = Readonly<Record<string, string | number | boolean>>;

export interface TraceSpan {
  readonly id: string;
  readonly traceId: string;
  readonly name: string;
  readonly durationMs: number;
  readonly context?: TraceSpanContext | undefined;
  readonly attributes: SpanAttributes;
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

export class Observability {
  private readonly tracer = trace.getTracer('nexus-observability');
  private readonly contextStorage = new AsyncLocalStorage<TraceSpanContext>();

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

    const otelSpan = this.tracer.startSpan(name, { attributes });
    const spanContext = otelSpan.spanContext();
    otelSpan.setStatus({ code: SpanStatusCode.OK });
    otelSpan.end();

    const fallbackId = crypto.randomUUID();
    return {
      id: spanContext.spanId.length > 0 ? spanContext.spanId : fallbackId,
      traceId: spanContext.traceId.length > 0 ? spanContext.traceId : fallbackId,
      name,
      durationMs,
      context: mergedContext,
      attributes,
    };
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
    const merged = this.mergeWithActiveContext(agentContext) ?? agentContext;
    const startedAt = Date.now();

    return this.contextStorage.run(merged, async () => {
      const attributes = buildAttributes(merged);
      const otelSpan = this.tracer.startSpan(name, { attributes });
      try {
        const result = await fn(merged);
        const durationMs = Date.now() - startedAt;
        otelSpan.setStatus({ code: SpanStatusCode.OK });
        otelSpan.end();

        const rawContext = otelSpan.spanContext();
        const fallbackId = crypto.randomUUID();
        const span: TraceSpan = {
          id: rawContext.spanId.length > 0 ? rawContext.spanId : fallbackId,
          traceId: rawContext.traceId.length > 0 ? rawContext.traceId : fallbackId,
          name,
          durationMs,
          context: merged,
          attributes,
        };
        return { result, span };
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        otelSpan.setStatus({ code: SpanStatusCode.ERROR, message });
        otelSpan.end();
        throw error;
      }
    });
  }
}
