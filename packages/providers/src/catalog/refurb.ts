import { defineProvider } from './define.js';

/** Refurb / liquidation / surplus: the primary source of "used" and "for parts" supply. */
export const refurbProviders = [
  defineProvider({
    definition: {
      id: 'shopgoodwill', name: 'ShopGoodwill', tier: 'T2', cost: 'free_open', category: 'liquidation',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q', 'priceMin', 'priceMax'],
      rateLimit: { rps: 1, burst: 3 },
      notes: 'Auction house for donated goods — enormous untested/broken PC supply.',
    },
    fixtureCount: 35, fixtureBehavior: 'normal',
  }),
  defineProvider({
    definition: {
      id: 'govdeals', name: 'GovDeals', tier: 'T2', cost: 'free_open', category: 'surplus',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 2 },
      notes: 'Government surplus auctions — office desktop pallets.',
    },
    fixtureCount: 20,
  }),
  defineProvider({
    definition: {
      id: 'publicsurplus', name: 'Public Surplus', tier: 'T2', cost: 'free_open', category: 'surplus',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 2 },
    },
    fixtureCount: 18,
  }),
  defineProvider({
    definition: {
      id: 'gsa-auctions', name: 'GSA Auctions', tier: 'T1', cost: 'free_open', category: 'surplus',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 2 },
      notes: 'Open government data endpoint.',
    },
    fixtureCount: 15,
  }),
  defineProvider({
    definition: {
      id: 'backmarket', name: 'Back Market', tier: 'T3', cost: 'free_open', category: 'refurbisher',
      regions: ['*'], kinds: ['pc', 'part'], nativeFacets: ['q', 'priceMin', 'priceMax', 'conditions'],
      rateLimit: { rps: 2, burst: 4 }, notes: 'Public Algolia search key exposed to the browser.',
    },
    fixtureCount: 25,
  }),
  defineProvider({
    definition: {
      id: 'newegg-refurb', name: 'Newegg Refurbished', tier: 'T2', cost: 'free_open', category: 'refurbisher',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q', 'priceMin', 'priceMax'],
      rateLimit: { rps: 1.5, burst: 4 },
    },
    fixtureCount: 30,
  }),
  defineProvider({
    definition: {
      id: 'dell-outlet', name: 'Dell Outlet', tier: 'T2', cost: 'free_open', category: 'refurbisher',
      regions: ['US'], kinds: ['pc'], nativeFacets: ['q', 'priceMin', 'priceMax'], rateLimit: { rps: 1, burst: 3 },
    },
    fixtureCount: 20,
  }),
  defineProvider({
    definition: {
      id: 'hp-renew', name: 'HP Renew', tier: 'T2', cost: 'free_open', category: 'refurbisher',
      regions: ['US'], kinds: ['pc'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
    },
    fixtureCount: 18,
  }),
  defineProvider({
    definition: {
      id: 'lenovo-outlet', name: 'Lenovo Outlet', tier: 'T2', cost: 'free_open', category: 'refurbisher',
      regions: ['US'], kinds: ['pc'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
    },
    fixtureCount: 18,
  }),
  defineProvider({
    definition: {
      id: 'apple-refurb', name: 'Apple Certified Refurbished', tier: 'T2', cost: 'free_open', category: 'refurbisher',
      regions: ['US', 'GB', 'DE'], kinds: ['pc'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 2 },
    },
    fixtureCount: 12,
  }),
  defineProvider({
    definition: {
      id: 'pcliquidations', name: 'PC Liquidations', tier: 'T4', cost: 'free_open', category: 'liquidation',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q', 'priceMin', 'priceMax'],
      rateLimit: { rps: 1, burst: 3 }, notes: 'Shopify storefront — refurb desktop specialist.',
    },
    fixtureCount: 22,
  }),
  defineProvider({
    definition: {
      id: 'discount-electronics', name: 'Discount Electronics', tier: 'T4', cost: 'free_open', category: 'liquidation',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
    },
    fixtureCount: 18,
  }),
  defineProvider({
    definition: {
      id: 'server-part-deals', name: 'Server Part Deals', tier: 'T4', cost: 'free_open', category: 'liquidation',
      regions: ['US'], kinds: ['part'], categories: ['server_parts', 'storage', 'memory', 'cpu'],
      nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 }, notes: 'Shopify storefront, enterprise gear.',
    },
    fixtureCount: 20,
  }),
];
