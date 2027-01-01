import { invalidLayout, rejectRow } from '../runtime/quality.js';
import { defineProvider } from './define.js';
import { getJson } from '../transports/rest-json.js';
import type { RawListing } from '@pc-scout/core';
import { decimal, offerId } from '../transports/offer-fields.js';

export const retailerProviders = [
  defineProvider({
    definition: {
      id: 'bestbuy', name: 'Best Buy', tier: 'T1', cost: 'free_key', category: 'retailer',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q'],
      rateLimit: { rps: 3, burst: 6 },
      credentials: { env: ['BESTBUY_API_KEY'], howTo: 'Free key at developer.bestbuy.com', free: true },
      notes: 'Products API; bulk product-archive JSON also available for T0 ingest.',
    },
    fixtureCount: 30,
    async fetch(ctx) {
      const terms = ctx.query.q?.trim() || (ctx.query.mode === 'part' ? ctx.query.category?.replaceAll('_', ' ') : '') || 'computer';
      const params = new URLSearchParams({
        apiKey: process.env.BESTBUY_API_KEY!.trim(), format: 'json', pageSize: String(Math.min(ctx.limit, 100)),
        show: 'sku,upc,manufacturer,modelNumber,name,salePrice,regularPrice,image,url,condition,onlineAvailability,inStoreAvailability,freeShipping,shippingCost',
      });
      const data = await getJson<{ products?: Array<Record<string, unknown>> }>(
        `https://api.bestbuy.com/v1/products((search=${encodeURIComponent(terms)}))?${params}`,
        { providerId: 'bestbuy', rateLimit: { rps: 3, burst: 6 }, signal: ctx.signal },
      );
      if (!Array.isArray(data?.products)) invalidLayout('Invalid Best Buy response');
      const items: RawListing[] = [];
      for (const p of data.products) {
        const sku = offerId(p?.sku);
        const price = decimal(p?.salePrice);
        if (!sku) { rejectRow('missing_id'); continue; }
        if (!price) { rejectRow('missing_price'); continue; }
        if (typeof p.url !== 'string') { rejectRow('invalid_link'); continue; }
        if (typeof p.name !== 'string') { rejectRow('parse_drift'); continue; }
        const brand = typeof p.manufacturer === 'string' ? p.manufacturer : undefined;
        const mpn = offerId(p.modelNumber);
        const upc = offerId(p.upc);
        items.push({
          externalId: sku, url: p.url, title: p.name, currency: 'USD', price,
          images: typeof p.image === 'string' ? [p.image] : [],
          originalPrice: decimal(p.regularPrice), condition: typeof p.condition === 'string' ? p.condition : undefined,
          identifiers: { sku, upc, mpn }, structured: { brand, mpn },
          freeShipping: typeof p.freeShipping === 'boolean' ? p.freeShipping : undefined,
          shippingCost: decimal(p.shippingCost),
          quantity: p.onlineAvailability === false && p.inStoreAvailability === false ? 0 : undefined,
          localPickupOnly: p.onlineAvailability === false && p.inStoreAvailability === true ? true : undefined,
          seller: { name: 'Best Buy', type: 'retailer' },
        });
      }
      return items;
    },
  }),
  defineProvider({
    definition: {
      id: 'newegg', name: 'Newegg', tier: 'T2', cost: 'free_open', category: 'retailer',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q', 'priceMin', 'priceMax'],
      rateLimit: { rps: 1.5, burst: 4 }, notes: 'Backend search JSON the storefront calls.',
    },
    fixtureCount: 35,
  }),
  defineProvider({
    definition: {
      id: 'microcenter', name: 'Micro Center', tier: 'T2', cost: 'free_open', category: 'retailer',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
      notes: 'Per-store inventory JSON — good for local pickup.',
    },
    fixtureCount: 25,
  }),
  defineProvider({
    definition: {
      id: 'bhphoto', name: 'B&H Photo', tier: 'T6', cost: 'free_open', category: 'retailer',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
      notes: 'JSON-LD product markup.',
    },
    fixtureCount: 20,
  }),
  defineProvider({
    definition: {
      id: 'walmart', name: 'Walmart', tier: 'T1', cost: 'free_key', category: 'retailer',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q', 'priceMin', 'priceMax'],
      rateLimit: { rps: 2, burst: 4 },
      credentials: { env: ['WALMART_IO_KEY'], howTo: 'Free key at walmart.io', free: true },
    },
    fixtureCount: 25,
  }),
  defineProvider({
    definition: {
      id: 'woot', name: 'Woot', tier: 'T1', cost: 'free_key', category: 'deals',
      regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
      credentials: { env: ['WOOT_API_KEY'], howTo: 'Free key via Woot developer portal', free: true },
    },
    fixtureCount: 12,
  }),
  ...[
    ['antonline', 'Antonline'], ['provantage', 'Provantage'], ['connection', 'Connection'],
    ['cdw', 'CDW'], ['insight', 'Insight'],
  ].map(([id, name]) =>
    defineProvider({
      definition: {
        id: id!, name: name!, tier: 'T6', cost: 'free_open', category: 'retailer',
        regions: ['US'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
        notes: 'JSON-LD product markup.',
      },
      fixtureCount: 15,
    }),
  ),
  defineProvider({
    definition: {
      id: 'canadacomputers', name: 'Canada Computers', tier: 'T2', cost: 'free_open', category: 'retailer',
      regions: ['CA'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
    },
    fixtureCount: 18,
  }),
  defineProvider({
    definition: {
      id: 'memoryexpress', name: 'Memory Express', tier: 'T2', cost: 'free_open', category: 'retailer',
      regions: ['CA'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
    },
    fixtureCount: 18,
  }),
  ...[
    ['scan-uk', 'Scan (UK)'], ['overclockers-uk', 'Overclockers UK'], ['ebuyer', 'Ebuyer'],
    ['ccl-online', 'CCL Online'], ['novatech', 'Novatech'],
  ].map(([id, name]) =>
    defineProvider({
      definition: {
        id: id!, name: name!, tier: 'T2', cost: 'free_open', category: 'retailer',
        regions: ['GB'], kinds: ['pc', 'part'], nativeFacets: ['q', 'priceMin', 'priceMax'],
        rateLimit: { rps: 1, burst: 3 },
      },
      fixtureCount: 20,
    }),
  ),
  ...[
    ['mindfactory', 'Mindfactory'], ['alternate', 'Alternate'], ['caseking', 'Caseking'],
    ['computeruniverse', 'Computeruniverse'],
  ].map(([id, name]) =>
    defineProvider({
      definition: {
        id: id!, name: name!, tier: 'T2', cost: 'free_open', category: 'retailer',
        regions: ['DE'], kinds: ['pc', 'part'], nativeFacets: ['q', 'priceMin', 'priceMax'],
        rateLimit: { rps: 1, burst: 3 },
      },
      fixtureCount: 20,
    }),
  ),
  ...[
    ['umart', 'Umart'], ['pccasegear', 'PCCaseGear'], ['scorptec', 'Scorptec'], ['msy', 'MSY'],
  ].map(([id, name]) =>
    defineProvider({
      definition: {
        id: id!, name: name!, tier: 'T2', cost: 'free_open', category: 'retailer',
        regions: ['AU'], kinds: ['pc', 'part'], nativeFacets: ['q'], rateLimit: { rps: 1, burst: 3 },
      },
      fixtureCount: 15,
    }),
  ),
  defineProvider({
    definition: {
      id: 'theserverstore', name: 'The Server Store', tier: 'T6', cost: 'free_open', category: 'retailer',
      regions: ['US'], kinds: ['part'], categories: ['server_parts', 'storage', 'cpu', 'memory'],
      nativeFacets: ['q'], rateLimit: { rps: 1, burst: 2 },
    },
    fixtureCount: 15,
  }),
  defineProvider({
    definition: {
      id: 'unixsurplus', name: 'UnixSurplus', tier: 'T7', cost: 'free_open', category: 'retailer',
      regions: ['US'], kinds: ['part'], categories: ['server_parts', 'storage'],
      nativeFacets: ['q'], rateLimit: { rps: 0.5, burst: 2 },
    },
    fixtureCount: 10,
  }),
];
