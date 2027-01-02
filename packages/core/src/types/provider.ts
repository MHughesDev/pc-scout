import type { ListingKind, PartCategory } from '../taxonomy/categories.js';
import type { Listing, ListingType } from './listing.js';
import type { SearchQuery } from './query.js';

/** Access rung — see docs/SPEC.md §2. Lower number = better data, cheaper. */
export type AccessTier =
  | 'T0' // bulk feed / data warehouse
  | 'T1' // official public API
  | 'T2' // backend/internal JSON the site's own SPA uses
  | 'T3' // hosted search index passthrough (Algolia/Typesense/Meili)
  | 'T4' // storefront platform API (Shopify/Woo/BigCommerce/Magento)
  | 'T5' // syndication feed (RSS/Atom/JSON Feed/sitemap)
  | 'T6' // structured markup (JSON-LD / microdata)
  | 'T7' // HTML scrape
  | 'T8'; // headless browser

/** Free-first policy — see docs/SPEC.md §2.2. */
export type CostTier = 'free_open' | 'free_key' | 'free_quota' | 'paid' | 'restricted';

export type ProviderCategory =
  | 'marketplace' | 'auction' | 'classifieds' | 'retailer' | 'refurbisher'
  | 'liquidation' | 'community' | 'deals' | 'price_comparison' | 'boutique' | 'surplus';

export interface RateLimitConfig {
  /** Sustained requests per second for this provider's host. */
  rps: number;
  /** Burst allowance. */
  burst?: number;
  /** Max concurrent in-flight requests. */
  concurrency?: number;
}

export interface ProviderCredentialSpec {
  /** Env var names this provider needs. All must be present to enable it. */
  env: string[];
  /** Optional local validation of scope and format. Never contacts the provider. */
  configured?: () => boolean;
  /** Where a user gets them, shown in the UI. */
  howTo: string;
  /** True when the credentials are free to obtain. */
  free: boolean;
}

/** Facet ids a provider can push down to the source instead of post-filtering. */
export type NativeFacet = string;

export interface ProviderDefinition {
  id: string;
  name: string;
  homepage?: string;
  favicon?: string;
  tier: AccessTier;
  cost: CostTier;
  category: ProviderCategory;
  /** ISO country codes the provider primarily serves; '*' for global. */
  regions: string[];
  currency?: string;
  kinds: ListingKind[];
  /** When set, the provider only carries these part categories. */
  categories?: PartCategory[];
  /** Restriction for providers which cannot serve other listing formats. */
  listingTypes?: ListingType[];
  /** Query constraints this adapter can never satisfy from its evidence. */
  unsupportedFilters?: ('excludeLots' | 'endingWithinHours' | 'listedWithinHours' | 'radiusKm' | 'hasImages' | 'localPickupOnly')[];
  /** Bounded public hardware terms only. Blank or unscoped requests are ineligible. */
  requiresKeyword?: boolean;
  nativeFacets: NativeFacet[];
  rateLimit: RateLimitConfig;
  credentials?: ProviderCredentialSpec;
  /** Disabled entries still appear in the UI with the reason shown. */
  enabled: boolean;
  /** An executable live adapter is registered. This does not assert reachability. */
  hasLiveFetch?: boolean;
  disabledReason?: string;
  /** Docs/notes shown in the provider inspector. */
  notes?: string;
  /** Rough expected latency, used for scheduling order. */
  expectedLatencyMs?: number;
}

export type ProviderState =
  | 'queued' | 'fetching' | 'parsing' | 'done'
  | 'error' | 'timeout' | 'rate_limited' | 'needs_credentials'
  | 'not_applicable' | 'circuit_open' | 'skipped' | 'disabled';

/** Counts at the adapter-to-normalizer boundary. Missing means unmeasured. */
export interface NormalizationCounts {
  /** Rows offered to the normalizer after page overlap removal and the configured cap. */
  rawReceived?: number;
  /** Invalid identities, invalid links or unparseable rows dropped at normalization. */
  rejected?: number;
  /** An adapter limit, incomplete later page or deadline curtailed collection. */
  truncated?: boolean;
}

/** Closed vocabulary. Never include provider text, request URLs or payloads here. */
export const QUALITY_REASONS = [
  'missing_id', 'invalid_link', 'missing_price', 'invalid_currency', 'unsupported_layout',
  'parse_drift', 'not_offer', 'query_mismatch', 'normalization_failed',
] as const;
export type QualityReason = (typeof QUALITY_REASONS)[number];

export interface ProviderQuality {
  /** Actual HTTP attempts including retries, robots and shared token issuance by the initiator. */
  requests: number;
  /** Observed transport responses with HTTP 2xx. Absent for older adapters. */
  successfulRequests?: number;
  /** Shared HTTP transport retries sent after any budget reservation. */
  retryRequests?: number;
  /** Reused listing responses. Historical counts may also include access rules. */
  cacheHits: number;
  /** Warm access policies in this execution only, separate from listing evidence. */
  policyCacheHits?: number;
  /** Observed candidates = extractionRejected + duplicates + capped + rawReceived. */
  sourceRows: number;
  extractionRejected: number;
  /** Repeated source identities removed before normalization, separate from result grouping. */
  duplicates: number;
  /** Observed rows beyond the limit. Never estimate the size of unrequested pages. */
  capped: number;
  /** Subset of fetched offers with explicit zero stock, retained for history. */
  unavailable: number;
  /** Unparseable or unsupported responses, independent of row counts. */
  layoutErrors: number;
  /** One code per extraction rejection, normalization rejection or layout error. */
  reasons: Partial<Record<QualityReason, number>>;
}

export interface ProviderRunStatus extends NormalizationCounts {
  /** Present on terminal statuses for attempted live providers only. */
  quality?: ProviderQuality;
  /** One final engine snapshot. Hidden members of a visible group and offers
   * omitted by the global limit belong to distinct populations. */
  display?: { unique: number; duplicateIds: number; visible: number; grouped: number; omitted: number };
  providerId: string;
  name: string;
  tier: AccessTier;
  cost: CostTier;
  state: ProviderState;
  phase?: string;
  fetched: number;
  kept: number;
  pages: number;
  elapsedMs: number;
  error?: string;
  /** Set when the provider could not push a facet and filtered locally. */
  postFiltered?: number;
}

export interface SearchContext {
  query: SearchQuery;
  signal: AbortSignal;
  /** Per-provider wall clock budget. */
  budgetMs: number;
  limit: number;
  now: () => number;
  log: (level: 'debug' | 'info' | 'warn' | 'error', msg: string, meta?: unknown) => void;
  /** Report incremental progress mid-fetch. */
  progress?: (p: { phase?: string; fetched?: number; pages?: number }) => void;
}

export interface ProviderResult extends NormalizationCounts {
  listings: Listing[];
  /** Facets the provider could not apply; the engine post-filters these. */
  residualFacets?: string[];
  pages?: number;
}

export interface Provider {
  definition: ProviderDefinition;
  /**
   * Returns false when this provider cannot serve the query at all
   * (wrong category, wrong region, unsupported kind) so the engine can skip
   * it without burning budget.
   */
  supports(query: SearchQuery): boolean;
  search(ctx: SearchContext): Promise<ProviderResult>;
  /** A successful live probe requires at least one usable, normalized row. */
  probe?(signal: AbortSignal): Promise<ProviderProbe>;
}

export interface ProviderProbe {
  ok: boolean;
  detail?: string;
  tier?: AccessTier;
  state?: 'disabled' | 'fixture_only' | 'needs_credentials' | 'unprobed' | 'empty' | 'rejected' | 'usable' | 'failed';
  received?: number;
  usable?: number;
}
