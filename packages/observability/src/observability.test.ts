import { describe, expect, it } from 'vitest';

import {
  asAgentCredentialId,
  asAgentId,
  asExecutionId,
  asOrganizationId,
  asToolId,
} from '@nexus/shared';

import {
  NEXUS_SERVICE_NAME,
  NEXUS_SPAN_EVENTS,
  NEXUS_SPAN_NAMES,
  NEXUS_TRACER_NAME,
  Observability,
  extractW3CTraceparentFromHeaders,
  initializeNexusOpenTelemetry,
  injectW3CTraceHeaders,
} from './index';

describe('@nexus/observability OpenTelemetry agent identity propagation', () => {
  const obs = new Observability();
  const orgId = asOrganizationId('11111111-1111-4111-8111-111111111111');
  const agentId = asAgentId('22222222-2222-4222-8222-222222222222');
  const credId = asAgentCredentialId('33333333-3333-4333-8333-333333333333');
  const execId = asExecutionId('44444444-4444-4444-8444-444444444444');
  const toolId = asToolId('55555555-5555-4555-8555-555555555555');

  it('should include agent identity attributes on spans directly and across nested async contexts', async () => {
    const directSpan = obs.createSpan('agent.tool.check', {
      agentId,
      organizationId: orgId,
      toolId,
      actorType: 'agent',
    });

    expect(directSpan.attributes).toEqual({
      'nexus.organization.id': orgId,
      'nexus.agent.id': agentId,
      'nexus.tool.id': toolId,
      'nexus.actor.type': 'agent',
    });

    const { result, span } = await obs.withAgentSpan(
      'execution.create',
      {
        agentId,
        organizationId: orgId,
        credentialId: credId,
        executionId: execId,
        actorType: 'agent',
      },
      async () => {
        const innerSpan = obs.createSpan('execution.enqueue');
        expect(innerSpan.attributes['nexus.agent.id']).toBe(agentId);
        expect(innerSpan.attributes['nexus.organization.id']).toBe(orgId);
        expect(innerSpan.attributes['nexus.agent.credential_id']).toBe(credId);
        return { accepted: true };
      }
    );

    expect(result).toEqual({ accepted: true });
    expect(span.name).toBe('execution.create');
    expect(span.attributes['nexus.agent.id']).toBe(agentId);
    expect(obs.getActiveContext()).toBeUndefined();
  });
});

describe('Phase 36 OpenTelemetry SDK, Standard Spans, W3C Propagation & OTLP Export', () => {
  it('bootstraps NodeSDK (nexus-api / nexus-tracer), records standard spans, attributes & events to console exporter in dev, and propagates W3C traceparent headers', async () => {
    const telemetry = initializeNexusOpenTelemetry({
      exporterMode: 'console',
      silentConsole: true,
    });

    try {
      expect(telemetry.serviceName).toBe(NEXUS_SERVICE_NAME);
      expect(telemetry.tracerName).toBe(NEXUS_TRACER_NAME);
      expect(telemetry.mode).toBe('console');
      expect(NEXUS_SPAN_NAMES).toEqual([
        'workflow.start',
        'agent.invoke',
        'tool.call',
        'llm.call',
        'approval.wait',
        'execution.complete',
      ]);
      expect(NEXUS_SPAN_EVENTS).toEqual(['retry', 'approve', 'reject', 'compensate']);

      const tracerObs = new Observability();
      expect(tracerObs.getTracerName()).toBe('nexus-tracer');

      const incomingTraceparent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
      const extracted = extractW3CTraceparentFromHeaders({ traceparent: incomingTraceparent });
      expect(extracted).toBe(incomingTraceparent);

      const { span } = await tracerObs.withExecutionSpan(
        'llm.call',
        {
          executionId: 'exec-otel-1',
          agentId: 'agent-otel-1',
          toolId: 'read-logs',
          organizationId: 'org-otel-1',
          riskLevel: 'high',
          tokensInput: 120,
          tokensOutput: 45,
          traceparent: incomingTraceparent,
        },
        async (handle) => {
          handle.addEvent('retry', { attempt: 2 });
          handle.addEvent('approve', { actor: 'admin-1' });
          const downstreamHeaders = injectW3CTraceHeaders();
          expect(downstreamHeaders['traceparent']).toMatch(/^00-4bf92f3577b34da6a3ce929d0e0e4736-/);
          return 'ok';
        }
      );

      expect(span.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
      expect(span.attributes).toMatchObject({
        executionId: 'exec-otel-1',
        agentId: 'agent-otel-1',
        toolId: 'read-logs',
        organizationId: 'org-otel-1',
        riskLevel: 'high',
        'tokens.input': 120,
        'tokens.output': 45,
      });

      await telemetry.forceFlush();
      const exported = telemetry.consoleExporter?.exportedSpans ?? [];
      expect(exported.length).toBeGreaterThanOrEqual(1);
      const llmSpan = exported.find((s) => s.name === 'llm.call');
      expect(llmSpan?.events.map((e) => e.name)).toEqual(['retry', 'approve']);
    } finally {
      await telemetry.shutdown();
    }
  });

  it('configures OTLPTraceExporter endpoint URL when OTEL_EXPORTER_OTLP_ENDPOINT / otlpEndpoint is provided', async () => {
    const telemetry = initializeNexusOpenTelemetry({
      serviceName: 'nexus-api',
      otlpEndpoint: 'http://signoz-collector.internal:4318',
      exporterMode: 'otlp',
    });

    try {
      expect(telemetry.serviceName).toBe('nexus-api');
      expect(telemetry.tracerName).toBe('nexus-tracer');
      expect(telemetry.mode).toBe('otlp');
      expect(telemetry.otlpEndpoint).toBe('http://signoz-collector.internal:4318/v1/traces');
    } finally {
      // Avoid flushing unreachable host endpoint in offline unit test; verify clean SDK registration
      const { trace } = await import('@opentelemetry/api');
      trace.disable();
    }
  });
});
