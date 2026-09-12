import { defineProvider } from './define.js';
import { getJson } from '../transports/rest-json.js';
import type { Condition, RawListing } from '@pc-scout/core';

/** eBay condition IDs → canonical ladder. https://developer.ebay.com condition IDs. */
const EBAY_CONDITION_MAP: Record<string, Condition> = {
  '1000': 'new', '1500': 'new_other', '1750': 'new_other', '2000': 'refurb_manufacturer',
  '2500': 'refurb_seller', '2750': 'refurb_seller', '3000': 'used_like_new', '4000': 'used_good',
  '5000': 'used_fair', '6000': 'used_fair', '7000': 'for_parts',
};

function ebayMarket(id: string, name: string, region: string) {
  return defineProvider({
    definition: {
      id, name, tier: 'T1', cost: 'free_key', category: 'marketplace', regions: [region],
      kinds: ['pc', 'part'], nativeFacets: ['q', 'priceMin', 'priceMax', 'conditions', 'listingTypes'],
      rateLimit: { rps: 4, burst: 10 },
      credentials: { env: ['EBAY_CLIENT_ID', 'EBAY_CLIENT_SECRET'], howTo: 'Free eBay developer account at developer.ebay.com', free: true },
      notes: 'Browse API — condition IDs incl. For parts or not working; item aspects give structured specs.',
    },
    conditionMap: EBAY_CONDITION_MAP,
    fixtureCount: 60,
    async fetch(ctx) {
      const token = process.env.EBAY_OAUTH_TOKEN; // client-credentials token, refreshed by the server on boot
      const params = new URLSearchParams({ q: ctx.query.q ?? 'computer', limit: String(Math.min(ctx.limit, 200)) });
      const data = await getJson<{ itemSummaries?: Array<Record<string, unknown>> }>(
        `https://api.ebay.com/buy/browse/v1/item_summary/search?${params}`,
        { providerId: id, rateLimit: { rps: 4, burst: 10 }, headers: { Authorization: `Bearer ${token}` }, signal: ctx.signal },
      );
      return (data.itemSummaries ?? []).map((it): RawListing => ({
        externalId: String(it.itemId), url: String(it.itemWebUrl), title: String(it.title),
        images: [(it.image as Record<string, unknown>)?.imageUrl as string].filter(Boolean),
        price: (it.price as Record<string, unknown>)?.value as string,
        currency: (it.price as Record<string, unknown>)?.currency as string,
        conditionId: it.conditionId as string, condition: it.condition as string,
        seller: { name: (it.seller as Record<string, unknown>)?.username as string, ratingRaw: (it.seller as Record<string, unknown>)?.feedbackPercentage as string },
      }));
    },
  });
}

export const marketplaceProviders = [
  ebayMarket('ebay-us', 'eBay (US)', 'US'),
  ebayMarket('ebay-gb', 'eBay (UK)', 'GB'),
  ebayMarket('ebay-de', 'eBay (Germany)', 'DE'),
  ebayMarket('ebay-au', 'eBay (Australia)', 'AU'),
  ebayMarket('ebay-ca', 'eBay (Canada)', 'CA'),

  defineProvider({
    definition: {
      id: 'mercadolibre-ar', name: 'MercadoLibre (Argentina)', tier: 'T1', cost: 'free_open',
      category: 'marketplace', regions: ['AR'], kinds: ['pc', 'part'],
      nativeFacets: ['q', 'priceMin', 'priceMax'], rateLimit: { rps: 3, burst: 6 },
      notes: 'Fully open public REST API, no key required.',
    },
    fixtureCount: 40,
    async fetch(ctx) {
      const data = await getJson<{ results?: Array<Record<string, unknown>> }>(
        `https://api.mercadolibre.com/sites/MLA/search?q=${encodeURIComponent(ctx.query.q ?? 'computadora')}`,
        { providerId: 'mercadolibre-ar', rateLimit: { rps: 3, burst: 6 }, signal: ctx.signal },
      );
      return (data.results ?? []).map((it): RawListing => ({
        externalId: String(it.id), url: String(it.permalink), title: String(it.title),
        images: [it.thumbnail as string].filter(Boolean), price: it.price as number, currency: 'ARS',
        condition: it.condition as string, seller: { type: 'business' },
      }));
    },
  }),

  defineProvider({
    definition: {
      id: 'offerup', name: 'OfferUp', tier: 'T2', cost: 'free_open', category: 'marketplace',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q', 'priceMin', 'priceMax'],
      rateLimit: { rps: 1.5, burst: 4 }, notes: 'Backend GraphQL used by the web client.',
    },
    fixtureCount: 45,
  }),
  defineProvider({
    definition: {
      id: 'mercari', name: 'Mercari', tier: 'T2', cost: 'free_open', category: 'marketplace',
      regions: ['US', 'JP'], kinds: ['pc', 'part'], nativeFacets: ['q', 'priceMin', 'priceMax', 'conditions'],
      rateLimit: { rps: 1.5, burst: 4 },
    },
    fixtureCount: 45,
  }),
  defineProvider({
    definition: {
      id: 'bonanza', name: 'Bonanza', tier: 'T2', cost: 'free_open', category: 'marketplace',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
    },
    fixtureCount: 25,
  }),
  defineProvider({
    definition: {
      id: 'swappa', name: 'Swappa', tier: 'T2', cost: 'free_open', category: 'marketplace',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
      notes: 'Used-tech-specialist marketplace; strong for laptops and phones-adjacent gear.',
    },
    fixtureCount: 30,
  }),
  defineProvider({
    definition: {
      id: 'jawa', name: 'Jawa', tier: 'T2', cost: 'free_open', category: 'marketplace',
      regions: ['US'], kinds: ['pc'], nativeFacets: ['q', 'priceMin', 'priceMax'], rateLimit: { rps: 1, burst: 3 },
      notes: 'Gaming-PC-specific marketplace.',
    },
    fixtureCount: 25,
  }),
  defineProvider({
    definition: {
      id: 'allegro-pl', name: 'Allegro (Poland)', tier: 'T1', cost: 'free_key', category: 'marketplace',
      regions: ['PL'], kinds: ['pc', 'part'], nativeFacets: ['q', 'priceMin', 'priceMax'],
      rateLimit: { rps: 2, burst: 5 },
      credentials: { env: ['ALLEGRO_CLIENT_ID', 'ALLEGRO_CLIENT_SECRET'], howTo: 'Free OAuth app at apps.developer.allegro.pl', free: true },
    },
    fixtureCount: 30,
  }),
  defineProvider({
    definition: {
      id: 'trademe-nz', name: 'Trade Me (NZ)', tier: 'T1', cost: 'free_key', category: 'marketplace',
      regions: ['NZ'], kinds: ['pc', 'part'], nativeFacets: ['q', 'priceMin', 'priceMax'],
      rateLimit: { rps: 2, burst: 5 },
      credentials: { env: ['TRADEME_API_KEY'], howTo: 'Free developer key at developer.trademe.co.nz', free: true },
    },
    fixtureCount: 25,
  }),
  defineProvider({
    definition: {
      id: 'ebid', name: 'eBid', tier: 'T5', cost: 'free_open', category: 'auction',
      regions: ['US', 'GB'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 2 },
      notes: 'Published RSS search feeds.',
    },
    fixtureCount: 15,
  }),
];
