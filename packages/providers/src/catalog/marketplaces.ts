import { invalidLayout, rejectRow } from '../runtime/quality.js';
import { decimal, offerId } from '../transports/offer-fields.js';
import { defineProvider } from './define.js';
import { getJson } from '../transports/rest-json.js';
import type { RawListing } from '@pc-scout/core';
import { ebayMarket } from './ebay.js';

export const marketplaceProviders = [
  ebayMarket('ebay-us', 'eBay (US)', 'US', 'en-US'),
  ebayMarket('ebay-gb', 'eBay (UK)', 'GB', 'en-GB'),
  ebayMarket('ebay-de', 'eBay (Germany)', 'DE', 'de-DE'),
  ebayMarket('ebay-au', 'eBay (Australia)', 'AU', 'en-AU'),
  ebayMarket('ebay-ca', 'eBay (Canada)', 'CA', 'en-CA'),
  ebayMarket('ebay-at', 'eBay (Austria)', 'AT', 'de-AT'),
  ebayMarket('ebay-be', 'eBay (Belgium)', 'BE', 'nl-BE'),
  ebayMarket('ebay-ch', 'eBay (Switzerland)', 'CH', 'de-CH'),
  ebayMarket('ebay-es', 'eBay (Spain)', 'ES', 'es-ES'),
  ebayMarket('ebay-fr', 'eBay (France)', 'FR', 'fr-FR'),
  ebayMarket('ebay-hk', 'eBay (Hong Kong)', 'HK', 'zh-HK'),
  ebayMarket('ebay-ie', 'eBay (Ireland)', 'IE', 'en-IE'),
  ebayMarket('ebay-it', 'eBay (Italy)', 'IT', 'it-IT'),
  ebayMarket('ebay-nl', 'eBay (Netherlands)', 'NL', 'nl-NL'),
  ebayMarket('ebay-pl', 'eBay (Poland)', 'PL', 'pl-PL'),
  ebayMarket('ebay-sg', 'eBay (Singapore)', 'SG', 'en-US'),

  defineProvider({
    definition: {
      id: 'mercadolibre-ar', name: 'MercadoLibre (Argentina)', tier: 'T1', cost: 'free_key',
      category: 'marketplace', regions: ['AR'], kinds: ['pc', 'part'],
      nativeFacets: ['q'], rateLimit: { rps: 1, burst: 1 },
      credentials: {
        env: ['MELI_ACCESS_TOKEN', 'PC_SCOUT_MLA_APPROVAL'], free: true,
        configured: () => process.env.PC_SCOUT_MLA_APPROVAL === 'search-and-history' &&
          /^[A-Za-z0-9._~-]{8,2048}$/.test(process.env.MELI_ACCESS_TOKEN ?? ''),
        howTo: 'Requires approved free MLA keyword search and local comparison/history rights. Seller-only access is insufficient.',
      },
      notes: 'Argentina only. General keyword availability remains unverified.',
    },
    fixtureCount: 40,
    async fetch(ctx) {
      const data = await getJson<{ results?: Array<Record<string, unknown>> }>(
        `https://api.mercadolibre.com/sites/MLA/search?q=${encodeURIComponent(ctx.query.q ?? 'computadora')}`,
        { providerId: 'mercadolibre-ar', rateLimit: { rps: 1, burst: 1 }, signal: ctx.signal,
          headers: { Authorization: 'Bearer ' + process.env.MELI_ACCESS_TOKEN } },
      );
      if (!Array.isArray(data?.results)) invalidLayout('Invalid MercadoLibre response');
      const items: RawListing[] = [];
      for (const it of data.results) {
        const id = offerId(it?.id);
        const price = decimal(it?.price);
        if (!id) { rejectRow('missing_id'); continue; }
        if (!price) { rejectRow('missing_price'); continue; }
        if (typeof it.title !== 'string' || !it.title.trim()) { rejectRow('parse_drift'); continue; }
        if (typeof it.permalink !== 'string' || !/^https:\/\/(?:www|articulo)\.mercadolibre\.com\.ar\/[^\s\\]+$/i.test(it.permalink)) { rejectRow('invalid_link'); continue; }
        if (typeof it.currency_id !== 'string' || !it.currency_id.trim()) { rejectRow('invalid_currency'); continue; }
        items.push({
          externalId: id, url: it.permalink, title: it.title, price, currency: it.currency_id,
          images: typeof it.thumbnail === 'string' ? [it.thumbnail] : [],
          quantity: it.available_quantity === 0 ? 0 : undefined,
          condition: typeof it.condition === 'string' ? it.condition : undefined, seller: { type: 'unknown' },
        });
      }
      return items;
    },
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
