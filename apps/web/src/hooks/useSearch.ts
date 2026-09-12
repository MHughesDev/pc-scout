import { useCallback, useRef, useState } from 'react';
import type { Listing, ListingGroup, ProviderPlanEntry, ProviderRunStatus, SearchQuery, SearchStats } from '@pc-scout/core';
import { startSearch, streamSearch } from '../lib/api.js';

export interface SearchState {
  status: 'idle' | 'running' | 'done' | 'error';
  providers: ProviderPlanEntry[];
  providerStatus: Record<string, ProviderRunStatus>;
  listings: Listing[];
  groups: ListingGroup[];
  progress: { done: number; total: number; totalFetched: number; totalKept: number; elapsedMs: number };
  stats?: SearchStats;
  error?: string;
}

const INITIAL: SearchState = {
  status: 'idle', providers: [], providerStatus: {}, listings: [], groups: [],
  progress: { done: 0, total: 0, totalFetched: 0, totalKept: 0, elapsedMs: 0 },
};

export function useSearch() {
  const [state, setState] = useState<SearchState>(INITIAL);
  const stopRef = useRef<() => void>();

  const run = useCallback(async (query: Partial<SearchQuery>) => {
    stopRef.current?.();
    setState({ ...INITIAL, status: 'running' });
    const searchId = await startSearch(query);
    const stop = streamSearch(
      searchId,
      (event) => {
        setState((prev) => {
          switch (event.type) {
            case 'search.started':
              return { ...prev, providers: event.providers };
            case 'provider.status':
              return { ...prev, providerStatus: { ...prev.providerStatus, [event.status.providerId]: event.status } };
            case 'results.batch':
              return { ...prev, listings: [...prev.listings, ...event.listings] };
            case 'results.merged':
              return { ...prev, groups: event.groups };
            case 'search.progress':
              return { ...prev, progress: { done: event.done, total: event.total, totalFetched: event.totalFetched, totalKept: event.totalKept, elapsedMs: event.elapsedMs } };
            case 'search.completed':
              return { ...prev, status: 'done', stats: event.stats };
            case 'search.error':
              return { ...prev, status: 'error', error: event.message };
            default:
              return prev;
          }
        });
      },
      () => setState((prev) => (prev.status === 'running' ? { ...prev, status: 'done' } : prev)),
    );
    stopRef.current = stop;
  }, []);

  return { state, run };
}
