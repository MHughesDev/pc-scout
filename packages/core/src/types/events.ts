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
  /** UTC publication used by a live search. Null means native amounts only. */
  fxAsOf?: number | null;
  durationMs: number;
  providersPlanned: number;
  coverage?: {
    registered: number;
    eligible: number;
    attempted: number;
    /** Independent normalized provider IDs before display filters. */
    usableOffers: number;
    providersWithOffers: number;
    /** Distinct outbound offer hostnames, never simulated domains. */
    liveOfferHosts: number;
    skipped: ProviderPlanEntry[];
  };
  providersSucceeded: number;
  providersFailed: number;
  totalFetched: number;
  totalKept: number;
  duplicatesMerged: number;
  /** Visible rows after grouping and the global limit. totalKept counts matching offers. */
  resultCount?: number;
  byProvider: ProviderRunStatus[];
  depth?: {
    normalized: number; filteredOut: number; groupedRows: number; outsideSnapshot: number;
    adapterCapped: number; withoutCounters: number; timeouts: number; skippedBeforeStart: number;
    partialWithoutTimeout: number; pages?: { size: number; total: number; token: string };
  };
  priceStats?: { min: number; median: number; max: number; currency: string };
}

/** The primary of each group follows the requested order. Every source is retained. */
export type ResultRow = Listing | ListingGroup;

export type SearchEvent =
  | { type: 'search.started'; searchId: string; mode?: 'fixtures' | 'live'; query: SearchQuery; providers: ProviderPlanEntry[]; startedAt: string }
  | { type: 'provider.status'; status: ProviderRunStatus }
  // All normalized observations for storage. Preview only IDs that passed the filters.
  | { type: 'results.batch'; providerId: string; listings: Listing[]; matchedIds?: string[] }
  // Replaces every preview, including on zero matches. Sent once before search.completed.
  | { type: 'results.snapshot'; rows: ResultRow[] }
  | { type: 'results.merged'; groups: ListingGroup[]; removedIds: string[] }
  | { type: 'facets.updated'; counts: Record<string, Record<string, number>> }
  | { type: 'search.progress'; done: number; total: number; totalFetched: number; totalKept: number; duplicatesMerged: number; elapsedMs: number }
  | { type: 'search.completed'; stats: SearchStats }
  | { type: 'search.error'; message: string; fatal: boolean };

export type SearchEventType = SearchEvent['type'];
