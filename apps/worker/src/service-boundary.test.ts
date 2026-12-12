import { generateKeyPairSync } from 'node:crypto';

import { expect, it } from 'vitest';

import { MockLLMProvider } from '@nexus/ai-core';
import { issueServiceProof } from '@nexus/shared';

import { InMemoryExecutionHistoryStore } from './activities/execution-history';
import { createRuntimeIncidentActivities } from './activities/incident.activities';

it('authenticates service identity before LLM calls and cached-result replay', async () => {
  const pair = generateKeyPairSync('ed25519');
  const signing = {
    SERVICE_SIGNING_KEY_ID: 'test',
    SERVICE_SIGNING_PRIVATE_KEY_PEM: pair.privateKey
      .export({ type: 'pkcs8', format: 'pem' })
      .toString(),
  };
  const env = {
    NODE_ENV: 'production',
    SERVICE_TRUSTED_PUBLIC_KEYS_JSON: JSON.stringify({
      test: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    }),
  };
  const activities = createRuntimeIncidentActivities(env, {
    llmProvider: new MockLLMProvider(),
    historyStore: new InMemoryExecutionHistoryStore(),
  });
  const input = { organizationId: 'org', executionId: 'exec', prompt: 'test' };
  await expect(activities.llmCompletionActivity(input)).rejects.toThrow('Service identity denied');
  const signed = { ...input, serviceProof: issueServiceProof(input, signing) };
  expect((await activities.llmCompletionActivity(signed)).reusedCachedResult).toBe(false);
  expect((await activities.llmCompletionActivity(signed)).reusedCachedResult).toBe(true);
  await expect(activities.llmCompletionActivity({ ...signed, prompt: 'tampered' })).rejects.toThrow(
    'Service identity denied'
  );
  await expect(activities.llmCompletionActivity(input)).rejects.toThrow('Service identity denied');
  await expect(
    activities.llmCompletionActivity({ ...signed, organizationId: 'other' })
  ).rejects.toThrow('Service identity denied');
});
