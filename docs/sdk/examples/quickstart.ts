import { NexusClient } from '@nexus/sdk';

export async function runQuickstart(): Promise<void> {
  const client = new NexusClient({
    baseUrl: process.env['NEXUS_API_BASE_URL'] ?? 'http://localhost:3001/api/v1',
    accessToken: process.env['NEXUS_ACCESS_TOKEN'],
    timeoutMs: 10_000,
    maxRetries: 2,
  });

  const agents = await client.agents.list({ status: 'production', limit: 20 });
  const firstAgentId = agents.items[0]?.id ?? '11111111-1111-4111-8111-111111111111';

  const validation = await client.workflows.validate({
    name: 'quickstart-incident-flow',
    description: 'Validate incident remediation workflow before creation',
    triggers: [{ type: 'webhook', config: { source: 'pagerduty' } }],
    steps: [
      {
        stepId: 'triage',
        agentId: firstAgentId,
        inputMapping: {},
        outputMapping: {},
        dependsOn: [],
        retryPolicy: { maximumAttempts: 3, initialInterval: '2s', backoffCoefficient: 2 },
        timeout: '30s',
      },
    ],
  });

  if (!validation.valid) {
    throw new Error(`Invalid workflow: ${validation.issues.join(', ')}`);
  }

  for await (const execution of client.executions.iterateCursor({ limit: 10 })) {
    // eslint-disable-next-line no-console
    console.log('Execution:', execution['id'], execution['status']);
  }
}
