/**
 * @nexus/observability - OpenTelemetry NodeSDK & OTLP/Console Exporter Bootstrap
 * Phase 36: OpenTelemetry Integration
 */

import { context as otelContext, propagation, trace } from '@opentelemetry/api';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { NodeSDK } from '@opentelemetry/sdk-node';

export const NEXUS_SERVICE_NAME = 'nexus-api';
export const NEXUS_TRACER_NAME = 'nexus-tracer';

type OtelTraceExporter = NonNullable<ConstructorParameters<typeof NodeSDK>[0]>['traceExporter'];
type SpanBatch = Parameters<NonNullable<OtelTraceExporter>['export']>[0];
type ExportResultCallback = Parameters<NonNullable<OtelTraceExporter>['export']>[1];

export interface ExportedConsoleSpanRecord {
  readonly traceId: string;
  readonly spanId: string;
  readonly name: string;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly events: readonly { readonly name: string }[];
  readonly durationHrTime: readonly [number, number];
}

export class NexusConsoleSpanExporter implements NonNullable<OtelTraceExporter> {
  readonly exportedSpans: ExportedConsoleSpanRecord[] = [];

  constructor(
    private readonly options: {
      readonly silent?: boolean | undefined;
      readonly onSpanExported?: ((span: ExportedConsoleSpanRecord) => void) | undefined;
    } = {}
  ) {}

  export(spans: SpanBatch, resultCallback: ExportResultCallback): void {
    for (const span of spans) {
      const ctx = span.spanContext();
      const record: ExportedConsoleSpanRecord = {
        traceId: ctx.traceId,
        spanId: ctx.spanId,
        name: span.name,
        attributes: { ...span.attributes },
        events: span.events.map((ev) => ({ name: ev.name })),
        durationHrTime: span.duration,
      };
      this.exportedSpans.push(record);
      this.options.onSpanExported?.(record);
      if (this.options.silent !== true) {
        process.stdout.write(`${JSON.stringify({ otelSpan: record })}\n`);
      }
    }
    resultCallback({ code: 0 });
  }

  async shutdown(): Promise<void> {
    // No persistent transport to close
  }

  async forceFlush(): Promise<void> {
    // Immediate synchronous export
  }
}

export interface NexusTelemetryOptions {
  readonly serviceName?: string | undefined;
  readonly otlpEndpoint?: string | undefined;
  readonly exporterMode?: 'auto' | 'otlp' | 'console' | undefined;
  readonly silentConsole?: boolean | undefined;
  readonly onConsoleSpan?: ((span: ExportedConsoleSpanRecord) => void) | undefined;
}

export interface NexusTelemetryHandle {
  readonly sdk: NodeSDK;
  readonly serviceName: string;
  readonly tracerName: string;
  readonly mode: 'otlp' | 'console';
  readonly otlpEndpoint?: string | undefined;
  readonly consoleExporter?: NexusConsoleSpanExporter | undefined;
  forceFlush(): Promise<void>;
  shutdown(): Promise<void>;
}

function buildOtlpTracesUrl(rawEndpoint: string): string {
  const trimmed = rawEndpoint.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/v1/traces') ? trimmed : `${trimmed}/v1/traces`;
}

/**
 * Initialize OpenTelemetry NodeSDK for NEXUS (`nexus-api` + `nexus-tracer`),
 * exporting to OTLP/HTTP (e.g. SigNoz/OTel Collector) when configured or console in dev.
 */
export function initializeNexusOpenTelemetry(
  options: NexusTelemetryOptions = {}
): NexusTelemetryHandle {
  const serviceName =
    options.serviceName?.trim() !== undefined && options.serviceName.trim().length > 0
      ? options.serviceName.trim()
      : NEXUS_SERVICE_NAME;

  const rawEndpoint =
    options.otlpEndpoint?.trim() ?? process.env['OTEL_EXPORTER_OTLP_ENDPOINT']?.trim() ?? '';
  const useOtlp =
    options.exporterMode === 'otlp' ||
    (options.exporterMode !== 'console' && rawEndpoint.length > 0);

  let traceExporter: NonNullable<OtelTraceExporter>;
  let consoleExporter: NexusConsoleSpanExporter | undefined;
  let resolvedEndpoint: string | undefined;

  if (useOtlp && rawEndpoint.length > 0) {
    resolvedEndpoint = buildOtlpTracesUrl(rawEndpoint);
    traceExporter = new OTLPTraceExporter({ url: resolvedEndpoint });
  } else {
    consoleExporter = new NexusConsoleSpanExporter({
      silent: options.silentConsole,
      onSpanExported: options.onConsoleSpan,
    });
    traceExporter = consoleExporter;
  }

  const sdk = new NodeSDK({
    serviceName,
    traceExporter,
  });
  sdk.start();

  const internalProvider = sdk as unknown as {
    _tracerProvider?: { forceFlush?: () => Promise<void> } | undefined;
  };

  return {
    sdk,
    serviceName,
    tracerName: NEXUS_TRACER_NAME,
    mode: resolvedEndpoint !== undefined ? 'otlp' : 'console',
    ...(resolvedEndpoint !== undefined ? { otlpEndpoint: resolvedEndpoint } : {}),
    ...(consoleExporter !== undefined ? { consoleExporter } : {}),
    forceFlush: async (): Promise<void> => {
      if (typeof internalProvider._tracerProvider?.forceFlush === 'function') {
        await internalProvider._tracerProvider.forceFlush();
      }
      if (traceExporter.forceFlush !== undefined) {
        await traceExporter.forceFlush();
      }
    },
    shutdown: async (): Promise<void> => {
      await sdk.shutdown();
      trace.disable();
      otelContext.disable();
      propagation.disable();
    },
  };
}
