import type { ProviderPlanEntry, ProviderRunStatus, ResultRow, SearchEvent, SearchStats } from '@pc-scout/core';

export interface SearchState {
  status: 'idle' | 'running' | 'done' | 'error';
  mode?: 'fixtures' | 'live';
  searchId?: string;
  providers: ProviderPlanEntry[];
  providerStatus: Record<string, ProviderRunStatus>;
  rows: ResultRow[];
  final: boolean;
  limit: number;
  progress: { done: number; total: number; totalFetched: number; totalKept: number; elapsedMs: number };
  stats?: SearchStats;
  error?: string;
}

export const initialSearch: SearchState = {
  status: 'idle', providers: [], providerStatus: {}, rows: [], final: false, limit: 500,
  progress: { done: 0, total: 0, totalFetched: 0, totalKept: 0, elapsedMs: 0 },
};

export function reduceSearch(state: SearchState, event: SearchEvent): SearchState {
  if (event.type === 'search.started') {
    return {
      ...initialSearch, status: 'running', searchId: event.searchId, providers: event.providers, mode: event.mode,
      limit: Math.max(0, Math.floor(event.query.limit ?? 500)),
    };
  }
  if (state.status !== 'running') return state;
  switch (event.type) {
    case 'provider.status':
      return { ...state, providerStatus: { ...state.providerStatus, [event.status.providerId]: event.status } };
    case 'results.batch': {
      if (state.final || !event.matchedIds?.length || state.rows.length >= state.limit) return state;
      const matched = new Set(event.matchedIds);
      const seen = new Set(state.rows.map((row) => row.id));
      const rows = [...state.rows];
      for (const listing of event.listings) {
        if (rows.length >= state.limit) break;
        if (!matched.has(listing.id) || seen.has(listing.id)) continue;
        seen.add(listing.id);
        rows.push(listing);
      }
      return { ...state, rows };
    }
    case 'results.snapshot':
      return { ...state, rows: event.rows, final: true };
    case 'search.progress':
      return { ...state, progress: event };
    case 'search.completed':
      if (!state.final) return { ...state, status: 'error', error: 'The final results were missing. Please retry.' };
      return { ...state, status: 'done', stats: event.stats };
    case 'search.error':
      return { ...state, status: 'error', error: event.message };
    default:
      return state;
  }
}

/** Expand only the authoritative groups in this result page, respecting its limit. */
export function visibleRows(rows: ResultRow[], grouped: boolean, limit: number): ResultRow[] {
  if (grouped) return rows;
  return rows.flatMap((row) => 'primary' in row
    ? [row.primary, ...row.sources.filter((source) => source.id !== row.primary.id)]
    : [row]).slice(0, limit);
}
