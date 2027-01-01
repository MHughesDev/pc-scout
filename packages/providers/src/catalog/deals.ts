import { defineProvider } from './define.js';
import { ozBargain } from './ozbargain.js';

// Keep the identities for old saved searches. No automatic fallback to HTML.
export const retiredDeals = [
  ['slickdeals-computers', 'Slickdeals (Computers)', 'US', 'Search RSS disallowed by robots.txt.'],
  ['hotukdeals', 'HotUKDeals', 'GB', 'Former RSS search returned HTTP 404 and HTML.'],
  ['dealnews', 'DealNews (Computers)', 'US', 'Published crawl delay requires shared pacing across processes.'],
] as const;

export const dealsProviders = [
  ozBargain,
  ...retiredDeals.map(([id, name, region, disabledReason]) => defineProvider({
    definition: {
      id, name, tier: 'T5', cost: 'free_open', category: 'deals', enabled: false, disabledReason,
      listingTypes: ['fixed'], unsupportedFilters: ['radiusKm', 'hasImages'],
      regions: [region], kinds: ['pc', 'part'], nativeFacets: [], rateLimit: { rps: 1, burst: 1 },
    },
  })),
];
