/**
 * @nexus/observability - OpenTelemetry Tracing & Metrics
 * Phase 2: Strict TypeScript Configuration
 */

export interface TraceSpan {
  readonly id: string;
  readonly name: string;
  readonly durationMs: number;
}

export class Observability {
  createSpan(name: string): TraceSpan {
    return {
      id: crypto.randomUUID(),
      name,
      durationMs: 0,
    };
  }
}
