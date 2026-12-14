import { Observability } from '@nexus/observability';
import {
  CircuitBreaker,
  CircuitOpenError,
  type CircuitOptions,
  type ToolResult,
} from '@nexus/shared';
import { ToolRegistry } from '@nexus/tool-registry';
export function configureCircuitTools(
  registry: ToolRegistry,
  organizationId: () => string | undefined,
  options: CircuitOptions = {}
): ToolRegistry {
  const wrapped = new ToolRegistry(),
    circuits = new Map<string, CircuitBreaker>(),
    observability = new Observability();
  for (const definition of registry.list()) {
    const registered = registry.get(definition.id);
    if (registered === undefined) continue;
    wrapped.register({
      definition,
      execute: async (call): Promise<ToolResult> => {
        const org = organizationId();
        if (org === undefined)
          return {
            ok: false,
            callId: call.id,
            toolId: call.toolId,
            error: 'Tenant context unavailable',
            code: 'AUTHORIZATION_DENIED',
            retryable: false,
            durationMs: 0,
          };
        const key = JSON.stringify([org, definition.id]);
        let circuit = circuits.get(key);
        if (circuit === undefined) {
          if (circuits.size >= 1000) {
            const idle = [...circuits.entries()].find(
              ([, value]) => value.snapshot().state === 'closed' && value.snapshot().inFlight === 0
            );
            if (idle !== undefined) circuits.delete(idle[0]);
            else
              return {
                ok: false,
                callId: call.id,
                toolId: call.toolId,
                error: 'Circuit registry capacity reached',
                code: 'CIRCUIT_CAPACITY',
                retryable: true,
                durationMs: 0,
              };
          }
          circuit = new CircuitBreaker({
            ...options,
            onTransition: (state): void => {
              void observability
                .withExecutionSpan(
                  'dependency.circuit.transition',
                  { organizationId: org, toolId: definition.id },
                  async (span) => {
                    span.setAttributes({
                      'dependency.kind': 'tool',
                      'circuit.state': state.state,
                      'circuit.failures': state.failures,
                    });
                  }
                )
                .catch(() => undefined);
            },
          });
          circuits.set(key, circuit);
        }
        try {
          return await circuit.run(
            () => registered.execute(call),
            () => true,
            (result) => !result.ok && result.retryable === true
          );
        } catch (error) {
          if (error instanceof CircuitOpenError)
            return {
              ok: false,
              callId: call.id,
              toolId: call.toolId,
              error: 'Dependency circuit open',
              code: 'CIRCUIT_OPEN',
              retryable: true,
              durationMs: 0,
            };
          throw error;
        }
      },
    });
  }
  return wrapped;
}
