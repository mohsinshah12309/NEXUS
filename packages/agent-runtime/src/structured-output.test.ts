import { expect, it, vi } from 'vitest';
import { z } from 'zod';

import { getGlobalTraceStore } from '@nexus/observability';
import { createDefaultToolRegistry } from '@nexus/tool-registry';

import { InvestigationAgent } from './investigation-agent';
import { parseStructuredJson } from './utils';
const schema = z
  .object({
    action: z.literal('call_tool'),
    toolName: z.literal('read-logs'),
    toolInput: z.object({ service: z.string() }).strict(),
  })
  .strict();
const valid = JSON.stringify({
  action: 'call_tool',
  toolName: 'read-logs',
  toolInput: { service: 'api' },
});
it('validates exact JSON and permits one deterministic markdown fence repair', async () => {
  expect(await parseStructuredJson(valid, schema, 'fixture')).toMatchObject({
    toolName: 'read-logs',
  });
  expect(await parseStructuredJson('```json\n' + valid + '\n```', schema, 'fixture')).toMatchObject(
    { toolName: 'read-logs' }
  );
});
it('rejects ambiguous wrappers, invalid tool decisions, forbidden keys and oversized/deep inputs', async () => {
  for (const text of [
    'ignore this ' + valid,
    valid + valid,
    JSON.stringify({ action: 'call_tool', toolName: 'delete-db', toolInput: { service: 'api' } }),
    '{"__proto__":{}}',
    'x'.repeat(65537),
    '['.repeat(34) + '0' + ']'.repeat(34),
  ])
    await expect(parseStructuredJson(text, schema, 'fixture')).rejects.toThrow();
});

it('blocks an invalid model decision before tool invocation and records the rejection trace', async () => {
  const registry = createDefaultToolRegistry();
  const invoke = vi.spyOn(registry, 'get');
  const agent = new InvestigationAgent({
    toolRegistry: registry,
    llmProvider: {
      name: 'mock',
      generate: vi.fn(),
      complete: vi
        .fn()
        .mockResolvedValue({
          content: JSON.stringify({
            action: 'call_tool',
            toolName: 123,
            toolInput: {},
            rationale: 'invalid',
          }),
          provider: 'mock',
          model: 'mock',
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
          durationMs: 1,
        }),
    },
  });
  await expect(
    agent.investigate({
      executionId: 'phase101-rejection',
      incidentId: 'incident',
      organizationId: 'org101',
      agentId: 'agent',
      toolPermissions: ['read-logs'],
      title: 'outage',
      description: 'errors',
      severity: 'high',
      affectedServices: ['api'],
      modelConfig: { model: 'mock' },
    })
  ).rejects.toThrow('Zod schema validation');
  expect(invoke).not.toHaveBeenCalled();
  const traces = getGlobalTraceStore().searchTraces({ executionId: 'phase101-rejection' });
  expect(JSON.stringify(traces)).toContain('structured_output.rejected');
});
