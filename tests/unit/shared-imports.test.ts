import { describe, expect, it } from 'vitest';

import { BaseAgentRuntime } from '@nexus/agent-runtime';
import { MockLLMProvider } from '@nexus/ai-core';
import { CreateAgentRequest } from '@nexus/contracts';
import { EvaluationRunner } from '@nexus/evaluations';
import { Observability } from '@nexus/observability';
import { PolicyEngine } from '@nexus/policy-engine';
import { asAgentId, asExecutionId, asOrganizationId, asToolId } from '@nexus/shared';
import { ToolRegistry } from '@nexus/tool-registry';

describe('Cross-package @nexus/shared integration', () => {
  it('should instantiate all workspace packages using @nexus/shared types cleanly', async () => {
    const agentId = asAgentId('agent-triage-1');
    const orgId = asOrganizationId('org-1');
    const executionId = asExecutionId('exec-1');
    const toolId = asToolId('read-logs');

    const parsedAgent = CreateAgentRequest.safeParse({
      name: 'Triage Agent',
      description: 'Classifies incident severity',
      modelConfig: {
        provider: 'ollama',
        model: 'llama3.1:8b',
        temperature: 0.1,
        maxTokens: 2048,
      },
      toolPermissions: ['read-logs'],
      budgetLimit: 20,
    });
    expect(parsedAgent.success).toBe(true);

    const llm = new MockLLMProvider();
    expect(await llm.generate('ping')).toContain('default');

    const runtime = new BaseAgentRuntime();
    expect(
      await runtime.execute({ ok: true }, { agentId, executionId, status: 'running' })
    ).toEqual({
      ok: true,
    });

    const registry = new ToolRegistry();
    registry.register({
      definition: {
        id: toolId,
        name: 'read-logs',
        description: 'Reads error logs',
        category: 'database',
        provider: 'internal',
        riskLevel: 'low',
        isIrreversible: false,
        inputSchema: { type: 'object', properties: { service: { type: 'string' } } },
        outputSchema: { type: 'object', properties: { lines: { type: 'array' } } },
      },
      execute: async (call) => ({
        ok: true,
        callId: call.id,
        toolId,
        output: { lines: [] },
        durationMs: 1,
      }),
    });
    expect(registry.list()).toHaveLength(1);

    const policy = new PolicyEngine();
    expect(
      policy.evaluate({
        agentId,
        organizationId: orgId,
        action: 'read-logs',
        resource: 'logs',
        riskLevel: 'low',
      }).allowed
    ).toBe(false);

    const obs = new Observability();
    expect(
      obs.createSpan('agent.invoke', { agentId, executionId, organizationId: orgId }).name
    ).toBe('agent.invoke');

    const evalRunner = new EvaluationRunner();
    const results = evalRunner.run([
      {
        id: 'case-1',
        workflowId: 'wf-1',
        input: { incident: 'HTTP 500' },
        expectedOutput: { severity: 'high' },
        expectedTools: ['read-logs'],
        riskLevel: 'low',
        tags: ['triage'],
      },
    ]);
    expect(results[0]?.passed).toBe(true);
  });
});
