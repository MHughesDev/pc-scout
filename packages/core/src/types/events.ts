import type { Listing, ListingGroup } from './listing.js';
import type { ProviderRunStatus, ProviderState, AccessTier, CostTier } from './provider.js';
import type { SearchQuery } from './query.js';

export interface ProviderPlanEntry {
  providerId: string;
  name: string;
  tier: AccessTier;
  cost: CostTier;
  regions: string[];
  state: ProviderState;
  reason?: string;
}

export interface SearchStats {
  durationMs: number;
  providersPlanned: number;
  providersSucceeded: number;
  providersFailed: number;
  totalFetched: number;
  totalKept: number;
  duplicatesMerged: number;
  byProvider: ProviderRunStatus[];
  priceStats?: { min: number; median: number; max: number; currency: string };
}

export type SearchEvent =
  | { type: 'search.started'; searchId: string; query: SearchQuery; providers: ProviderPlanEntry[]; startedAt: string }
  | { type: 'provider.status'; status: ProviderRunStatus }
  | { type: 'results.batch'; providerId: string; listings: Listing[] }
  | { type: 'results.merged'; groups: ListingGroup[]; removedIds: string[] }
  | { type: 'facets.updated'; counts: Record<string, Record<string, number>> }
  | { type: 'search.progress'; done: number; total: number; totalFetched: number; totalKept: number; duplicatesMerged: number; elapsedMs: number }
  | { type: 'search.completed'; stats: SearchStats }
  | { type: 'search.error'; message: string; fatal: boolean };

export type SearchEventType = SearchEvent['type'];
