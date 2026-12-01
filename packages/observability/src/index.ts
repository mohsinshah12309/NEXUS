/**
 * @nexus/observability - OpenTelemetry Tracing & Metrics
 * Phase 6: Integrated with @nexus/shared domain types
 */

import type { AgentId, ExecutionId, OrganizationId, ToolId } from '@nexus/shared';

export interface TraceSpanContext {
  readonly executionId?: ExecutionId;
  readonly agentId?: AgentId;
  readonly organizationId?: OrganizationId;
  readonly toolId?: ToolId;
}

export interface TraceSpan {
  readonly id: string;
  readonly name: string;
  readonly durationMs: number;
  readonly context?: TraceSpanContext | undefined;
}

export class Observability {
  createSpan(name: string, context?: TraceSpanContext): TraceSpan {
    return {
      id: crypto.randomUUID(),
      name,
      durationMs: 0,
      context,
    };
  }
}
