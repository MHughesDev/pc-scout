import { defineProvider } from './define.js';

/**
 * Paid-tier examples, shipped DISABLED per the free-first policy
 * (docs/SPEC.md §2.2). They register in the catalog so the UI can show
 * "available as an upgrade" rather than silently not existing, but they
 * never run unless an operator flips `enabled` after providing billing.
 */
export const paidProviders = [
  defineProvider({
    definition: {
      id: 'google-shopping-serpapi', name: 'Google Shopping (via SerpAPI)', tier: 'T1', cost: 'paid',
      category: 'price_comparison', regions: ['*'], kinds: ['pc', 'part'], nativeFacets: ['q'],
      rateLimit: { rps: 1, burst: 2 }, enabled: false,
      disabledReason: 'Requires a paid SerpAPI plan. Disabled by the free-first default; enable in provider settings if you have a key.',
      credentials: { env: ['SERPAPI_KEY'], howTo: 'Paid plan at serpapi.com', free: false },
    },
    fixtureCount: 0,
  }),
  defineProvider({
    definition: {
      id: 'amazon-renewed-paapi', name: 'Amazon Renewed / Warehouse', tier: 'T1', cost: 'paid',
      category: 'refurbisher', regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q'],
      rateLimit: { rps: 1, burst: 2 }, enabled: false,
      disabledReason: 'PA-API requires an active affiliate account with qualifying sales at scale.',
      credentials: { env: ['AMAZON_PAAPI_ACCESS_KEY', 'AMAZON_PAAPI_SECRET_KEY', 'AMAZON_PAAPI_PARTNER_TAG'], howTo: 'Amazon Associates PA-API credentials', free: false },
    },
    fixtureCount: 0,
  }),
];
