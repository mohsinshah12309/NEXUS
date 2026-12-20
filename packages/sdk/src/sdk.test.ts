import { describe, expect, it, vi } from 'vitest';

import type { NexusRateLimitError } from './index';
import { NexusAuthError, NexusClient, NexusValidationError } from './index';

describe('Phase 56 @nexus/sdk Developer SDK tests', () => {
  it('validates workflows locally, retries transient failures, maps typed errors & iterates cursors', async () => {
    let callCount = 0;
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      callCount += 1;
      const target = String(url);
      if (target.includes('/agents') && callCount === 1) {
        return new Response(JSON.stringify({ message: 'Transient overload' }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (target.includes('/agents')) {
        return new Response(
          JSON.stringify({
            items: [],
            pagination: { page: 1, limit: 20, total: 0, totalPages: 1, hasNext: false },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (target.includes('cursor=c2')) {
        return new Response(
          JSON.stringify({ items: [{ id: 'exec-2' }], nextCursor: null, hasMore: false }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (target.includes('/executions/search')) {
        return new Response(
          JSON.stringify({ items: [{ id: 'exec-1' }], nextCursor: 'c2', hasMore: true }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (target.includes('/evaluations/runs')) {
        return new Response(JSON.stringify({ message: 'Unauthorized key' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ message: 'Rate limited' }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '12' },
      });
    });

    const client = new NexusClient({
      baseUrl: 'http://localhost:3001/api/v1',
      apiKey: 'nxs-dev-key',
      maxRetries: 1,
      retryDelayMs: 1,
      fetchImpl: fetchMock,
    });

    // Retry succeeds on 503 -> 200
    const agentsPage = await client.agents.list();
    expect(agentsPage.pagination.page).toBe(1);

    // Cursor pagination collects items across pages
    const cursorItems: Record<string, unknown>[] = [];
    for await (const item of client.executions.iterateCursor({ limit: 1 })) {
      cursorItems.push(item);
    }
    expect(cursorItems).toEqual([{ id: 'exec-1' }, { id: 'exec-2' }]);

    // Workflow validation succeeds cleanly on valid schema
    const validWorkflow = await client.workflows.validate({
      name: 'db-recovery-workflow',
      description: 'Automated database failure triage and remediation',
      triggers: [{ type: 'webhook', config: { source: 'pagerduty' } }],
      steps: [
        {
          stepId: 'step-1',
          agentId: '11111111-1111-4111-8111-111111111111',
          inputMapping: {},
          outputMapping: {},
          dependsOn: [],
          retryPolicy: { maximumAttempts: 3, initialInterval: '2s', backoffCoefficient: 2 },
          timeout: '30s',
        },
      ],
    });
    expect(validWorkflow.valid).toBe(true);

    // Client-side Zod validation throws NexusValidationError without network round-trip
    await expect(
      client.executions.create({
        workflowVersionId: 'not-a-uuid',
        input: {},
      })
    ).rejects.toBeInstanceOf(NexusValidationError);

    // Maps 401 -> NexusAuthError
    await expect(
      client.evaluations.run({
        agentVersionId: 'v1',
        evaluatorMode: 'fuzzy_match',
        includeBaselineSuite: true,
      })
    ).rejects.toBeInstanceOf(NexusAuthError);

    // Maps 429 -> NexusRateLimitError with retryAfterSeconds
    const clientNoRetry = new NexusClient({
      baseUrl: 'http://localhost:3001/api/v1',
      apiKey: 'k',
      maxRetries: 0,
      fetchImpl: async () =>
        new Response(JSON.stringify({ message: 'Too many requests' }), {
          status: 429,
          headers: { 'content-type': 'application/json', 'retry-after': '15' },
        }),
    });
    await expect(
      clientNoRetry.chaos.run({
        targetAgentId: 'triage',
        scenario: 'llm_timeout',
        environment: 'staging',
        probability: 0.25,
        durationSeconds: 30,
        allowProductionOverride: false,
      })
    ).rejects.toMatchObject({
      retryAfterSeconds: 15,
    } satisfies Partial<NexusRateLimitError>);
  });
});
