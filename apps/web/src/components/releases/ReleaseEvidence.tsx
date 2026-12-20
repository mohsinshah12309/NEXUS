'use client';

import { useState } from 'react';

import type { AgentReleaseResponseDTO } from '@nexus/contracts';
import type { AgentReadinessScorecard } from '@nexus/shared';

import { NexusWebApiClient } from '../../lib/api-client';
import { useLiveApiSync } from '../../lib/use-live-api-sync';
import { SceneIntro } from '../layout/Studio';
import { readTargetValue } from '../ui/form-helpers';

import { ReadinessScorecardPanel } from './ReadinessScorecardPanel';

const client = new NexusWebApiClient({ baseUrl: '/api/v1' });

export function ReleaseEvidence(): JSX.Element {
  const agents = useLiveApiSync({
    initialData: [] as Awaited<ReturnType<typeof client.listAgents>>['items'],
    fetchData: async (signal) => (await client.listAgents(1, 100, signal)).items,
  });
  const [selected, select] = useState('');
  const agent = agents.data.find((item) => item.id === selected) ?? agents.data[0];

  return (
    <>
      {!agent && (
        <SceneIntro route="releases">
          <h1>Releases</h1>
        </SceneIntro>
      )}
      <section aria-label="Release evidence filters">
        {agents.isSyncing ? <p role="status">Loading workspace agents…</p> : null}
        {agents.status === 'connected' && agents.data.length === 0 && !agents.isSyncing ? (
          <p>No workspace agents found. Add a workspace agent to see its readiness and releases.</p>
        ) : null}
        {agents.errorMessage !== null ? (
          <p role="status">Release evidence is unavailable. Sign in and check workspace access.</p>
        ) : null}
        <button type="button" onClick={() => void agents.refresh()}>
          Refresh agents
        </button>
        {agent && (
          <label>
            Workspace agent
            <select
              value={agent.id}
              onChange={(event) => select(readTargetValue(event.currentTarget))}
            >
              {agents.data.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </section>
      {agent && <AgentReleaseEvidence key={agent.id} agentId={agent.id} name={agent.name} />}
    </>
  );
}

function AgentReleaseEvidence({ agentId, name }: { agentId: string; name: string }): JSX.Element {
  const resource = '/agents/' + encodeURIComponent(agentId);
  const evidence = useLiveApiSync<{
    scorecard: AgentReadinessScorecard;
    releases: readonly AgentReleaseResponseDTO[];
  } | null>({
    initialData: null,
    fetchData: async (signal) => {
      const [scorecard, history] = await Promise.all([
        client.request<AgentReadinessScorecard>(resource + '/readiness', { signal }),
        client.request<{ items: AgentReleaseResponseDTO[] }>(resource + '/releases', { signal }),
      ]);
      return { scorecard, releases: history.items };
    },
  });
  if (evidence.errorMessage !== null)
    return (
      <p role="status">
        Unable to load readiness and release records.{' '}
        <button onClick={() => void evidence.refresh()}>Retry</button>
      </p>
    );
  if (evidence.data === null) return <p role="status">Loading readiness and release records…</p>;
  return (
    <>
      <ReadinessScorecardPanel
        scorecard={{ ...evidence.data.scorecard, agentId, agentName: name }}
        releases={evidence.data.releases.map((release) => ({
          ...release,
          summary: release.releaseNotes.summary,
          promptChanged: release.releaseNotes.promptChanged,
          toolsAdded: release.releaseNotes.toolsAdded,
          toolsRemoved: release.releaseNotes.toolsRemoved,
        }))}
      />
      {evidence.data.releases.length === 0 ? (
        <p>No release decisions have been recorded for this agent.</p>
      ) : null}
    </>
  );
}
