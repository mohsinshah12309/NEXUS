import { expect, it } from 'vitest';

import { InMemoryExecutionHistoryStore } from './activities/execution-history';
import { createIncidentActivities } from './activities/incident.activities';
it('checkpoints a correlated handoff once and reuses its message identity on retry', async () => {
  const historyStore = new InMemoryExecutionHistoryStore();
  const activities = createIncidentActivities({ historyStore });
  const input = {
    organizationId: 'org',
    executionId: 'execution',
    incidentId: 'incident',
    agentId: 'agent',
    title: 'outage',
    description: 'failure',
    severity: 'high' as const,
    affectedServices: ['api'],
  };
  const first = await activities.triageActivity(input),
    replay = await activities.triageActivity(input);
  expect(first.handoffMessage).toMatchObject({
    protocolVersion: 1,
    organizationId: 'org',
    executionId: 'execution',
    correlationId: 'execution',
    fromAgentId: 'agent:triage',
    type: 'handoff',
    payload: { incidentId: 'incident' },
  });
  expect(replay.handoffMessage?.id).toBe(first.handoffMessage?.id);
  expect(replay.reusedCachedResult).toBe(true);
  expect(historyStore.records.size).toBe(1);
});
