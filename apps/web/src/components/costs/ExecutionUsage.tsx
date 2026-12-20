'use client';
import { NexusWebApiClient } from '../../lib/api-client';
import { useLiveApiSync } from '../../lib/use-live-api-sync';
import { NexusCard } from '../ui/primitives';

interface Summary {
  readonly available: boolean;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly knownCostUsd: number;
  readonly pendingCalls: number;
  readonly unpricedCalls: number;
  readonly estimatedCalls: number;
  readonly recordedCalls?: number;
}
const client = new NexusWebApiClient({ baseUrl: '/api/v1' });
export function ExecutionUsage({ executionId }: { executionId: string }): JSX.Element {
  const usage = useLiveApiSync<Summary | null>({
    initialData: null,
    fetchData: (signal) =>
      client.request<Summary>(
        '/costs/executions/' + encodeURIComponent(executionId) + '/provider-usage',
        { signal }
      ),
  });
  const record = usage.data;
  return (
    <NexusCard title="Provider usage for this execution">
      {usage.isSyncing ? <p role="status">Loading usage…</p> : null}
      {usage.errorMessage !== null ? <p>Provider usage is temporarily unavailable.</p> : null}
      {record !== null && usage.errorMessage === null ? (
        !record.available || ((record.recordedCalls ?? 0) === 0 && record.pendingCalls === 0) ? (
          <p>No provider usage was recorded for this execution.</p>
        ) : (
          <>
            <p>
              {record.inputTokens.toLocaleString()} input tokens ·{' '}
              {record.outputTokens.toLocaleString()} output tokens · Known cost $
              {record.knownCostUsd.toFixed(6)}
            </p>
            <p>
              {record.recordedCalls ?? 0} recorded · {record.pendingCalls} pending ·{' '}
              {record.unpricedCalls} unpriced · {record.estimatedCalls} with estimated or missing
              token counts
            </p>
          </>
        )
      ) : null}
      <button type="button" onClick={() => void usage.refresh()}>
        Refresh usage
      </button>
    </NexusCard>
  );
}
