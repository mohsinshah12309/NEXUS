'use client';

/**
 * @nexus/web - Live API Connection Status Badge & Refresh Bar
 * Phase 66: Truthful Connected vs Preview indicator with accessible refresh control
 */

import type { LiveConnectionStatus } from '../../lib/use-live-api-sync';

import { NexusBadge, NexusButton } from './primitives';

export interface LiveSyncStatusBarProps {
  readonly status: LiveConnectionStatus;
  readonly isSyncing: boolean;
  readonly lastSyncedAt?: string | null | undefined;
  readonly errorMessage?: string | null | undefined;
  readonly onRefresh: () => void;
  readonly testId?: string | undefined;
}

export function LiveSyncStatusBar({
  status,
  isSyncing,
  lastSyncedAt,
  errorMessage,
  onRefresh,
  testId = 'live-api-status-bar',
}: LiveSyncStatusBarProps): JSX.Element {
  const connected = status === 'connected';

  return (
    <div
      data-testid={testId}
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '0.625rem',
      }}
    >
      <NexusBadge variant={connected ? 'success' : 'warning'}>
        {connected ? 'Live API Connected' : 'Offline Preview'}
      </NexusBadge>
      {lastSyncedAt !== null && lastSyncedAt !== undefined && connected ? (
        <span className="nx-muted" style={{ fontSize: '0.78rem' }}>
          Synced {lastSyncedAt}
        </span>
      ) : null}
      {!connected && errorMessage !== null && errorMessage !== undefined ? (
        <span className="nx-muted" style={{ fontSize: '0.78rem' }}>
          Unable to update. Try again shortly.
        </span>
      ) : null}
      <NexusButton
        type="button"
        variant="secondary"
        frequency="high"
        disabled={isSyncing}
        onClick={onRefresh}
      >
        {isSyncing ? 'Syncing...' : 'Refresh'}
      </NexusButton>
    </div>
  );
}
