import { defineProvider } from './define.js';

/** Price-comparison engines double as spec-enrichment sources (deep part specs). */
export const comparisonProviders = [
  defineProvider({
    definition: {
      id: 'geizhals', name: 'Geizhals', tier: 'T2', cost: 'free_open', category: 'price_comparison',
      regions: ['DE', 'AT'], kinds: ['part'], nativeFacets: ['q', 'priceMin', 'priceMax'],
      rateLimit: { rps: 1, burst: 3 }, notes: 'Deep structured part specs; also useful for enrichment.',
    },
    fixtureCount: 25,
  }),
  defineProvider({
    definition: {
      id: 'pricerunner-uk', name: 'PriceRunner (UK)', tier: 'T2', cost: 'free_open', category: 'price_comparison',
      regions: ['GB'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
    },
    fixtureCount: 20,
  }),
  defineProvider({
    definition: {
      id: 'prisjakt', name: 'Prisjakt', tier: 'T2', cost: 'free_open', category: 'price_comparison',
      regions: ['SE', 'NO'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
    },
    fixtureCount: 18,
  }),
  defineProvider({
    definition: {
      id: 'idealo', name: 'Idealo', tier: 'T2', cost: 'free_open', category: 'price_comparison',
      regions: ['DE'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
    },
    fixtureCount: 18,
  }),
  defineProvider({
    definition: {
      id: 'pcpartpicker', name: 'PCPartPicker', tier: 'T7', cost: 'free_open', category: 'price_comparison',
      regions: ['US', 'GB', 'CA', 'AU', 'DE'], kinds: ['part'], nativeFacets: ['q'],
      rateLimit: { rps: 0.5, burst: 1 }, notes: 'Rate-limited hard; polite crawl only, low volume.',
    },
    fixtureCount: 15,
  }),
];
