'use client';

/**
 * @nexus/web - Reusable Live API Data Sync Hook
 * Phase 66: Abort-safe browser mount/refresh synchronization with truthful Connected vs Offline Preview state
 */

import { useCallback, useEffect, useRef, useState } from 'react';

export type LiveConnectionStatus = 'offline' | 'connected';

export interface UseLiveApiSyncOptions<T> {
  readonly initialData: T;
  readonly fetchData: (signal: AbortSignal) => Promise<T>;
  readonly enabled?: boolean | undefined;
}

export interface UseLiveApiSyncResult<T> {
  readonly data: T;
  readonly status: LiveConnectionStatus;
  readonly isSyncing: boolean;
  readonly errorMessage: string | null;
  readonly lastSyncedAt: string | null;
  readonly refresh: () => Promise<void>;
  readonly setLiveData: (updater: T | ((prev: T) => T)) => void;
  readonly markOffline: (message: string) => void;
}

function isAbortLikeError(err: unknown): boolean {
  if (err instanceof DOMException && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
    return err.name === 'AbortError';
  }
  return err instanceof Error && err.name === 'AbortError';
}

export function formatApiErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return fallback;
}

export function useLiveApiSync<T>({
  initialData,
  fetchData,
  enabled = true,
}: UseLiveApiSyncOptions<T>): UseLiveApiSyncResult<T> {
  const [data, setData] = useState<T>(initialData);
  const [status, setStatus] = useState<LiveConnectionStatus>('offline');
  const [isSyncing, setIsSyncing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const fetchDataRef = useRef(fetchData);
  fetchDataRef.current = fetchData;

  const activeControllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const runSync = useCallback(async (): Promise<void> => {
    if (activeControllerRef.current !== null) {
      activeControllerRef.current.abort();
    }
    const controller = new AbortController();
    activeControllerRef.current = controller;
    setIsSyncing(true);

    try {
      const next = await fetchDataRef.current(controller.signal);
      if (!mountedRef.current || controller.signal.aborted) {
        return;
      }
      setData(next);
      setStatus('connected');
      setErrorMessage(null);
      setLastSyncedAt(new Date().toISOString().slice(11, 19) + 'Z');
    } catch (err: unknown) {
      if (!mountedRef.current || controller.signal.aborted || isAbortLikeError(err)) {
        return;
      }
      setStatus('offline');
      setErrorMessage(formatApiErrorMessage(err, 'Live API unreachable'));
    } finally {
      if (mountedRef.current && activeControllerRef.current === controller) {
        activeControllerRef.current = null;
        setIsSyncing(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    if (enabled) {
      void runSync();
    }
    return (): void => {
      mountedRef.current = false;
      if (activeControllerRef.current !== null) {
        activeControllerRef.current.abort();
        activeControllerRef.current = null;
      }
    };
  }, [enabled, runSync]);

  const setLiveData = useCallback((updater: T | ((prev: T) => T)): void => {
    setData(updater);
    setStatus('connected');
    setErrorMessage(null);
    setLastSyncedAt(new Date().toISOString().slice(11, 19) + 'Z');
  }, []);

  const markOffline = useCallback((message: string): void => {
    setStatus('offline');
    setErrorMessage(message);
  }, []);

  return {
    data,
    status,
    isSyncing,
    errorMessage,
    lastSyncedAt,
    refresh: runSync,
    setLiveData,
    markOffline,
  };
}
