import { collectPages } from '../runtime/pages.js';
import { defineProvider } from './define.js';
import { fetchShopifyProducts } from '../transports/shopify.js';

/** Candidates with Shopify adapters. Network coverage still needs verification. */
const SHOPIFY_STORES: Array<{ id: string; name: string; domain: string; region: string }> = [
  { id: 'shop-nzxt-bld', name: 'NZXT BLD', domain: 'nzxt.com', region: 'US' },
  { id: 'shop-originpc', name: 'Origin PC', domain: 'originpc.com', region: 'US' },
  { id: 'shop-maingear', name: 'Maingear', domain: 'maingear.com', region: 'US' },
  { id: 'shop-ibuypower', name: 'iBUYPOWER', domain: 'ibuypower.com', region: 'US' },
  { id: 'shop-cyberpowerpc', name: 'CyberPowerPC', domain: 'cyberpowerpc.com', region: 'US' },
  { id: 'shop-starforge', name: 'Starforge Systems', domain: 'starforgesystems.com', region: 'US' },
  { id: 'shop-periphio', name: 'Periphio', domain: 'periphio.com', region: 'US' },
  { id: 'shop-corsair', name: 'Corsair', domain: 'corsair.com', region: 'US' },
  { id: 'shop-thermaltake', name: 'Thermaltake', domain: 'thermaltakeusa.com', region: 'US' },
  { id: 'shop-fractal', name: 'Fractal Design', domain: 'fractal-design.com', region: 'US' },
  { id: 'shop-lianli', name: 'Lian Li', domain: 'lian-li.com', region: 'US' },
];

// No network destinations for illustrative examples.
const SAMPLES = [
  { id: 'shop-blackview', name: 'Modding & repair shop (sample)', region: 'US' },
  { id: 'woo-pc-repair-shop', name: 'Local PC Repair Co-op (sample)', region: 'US' },
  { id: 'woo-refurb-shop-uk', name: 'UK Refurb Shop (sample)', region: 'GB' },
];

export const storefrontProviders = [
  ...SHOPIFY_STORES.map((s) =>
    defineProvider({
      definition: {
        id: s.id, name: s.name, tier: 'T4', cost: 'free_open', category: 'boutique',
        regions: [s.region], kinds: ['pc', 'part'], nativeFacets: ['q'],
        rateLimit: { rps: 1, burst: 3 }, notes: 'Shopify /products.json storefront endpoint.',
      },
      fixtureCount: 15,
      async fetch(ctx) {
        return collectPages(ctx, (page, limit) => fetchShopifyProducts({
          domain: s.domain, providerId: s.id, rateLimit: { rps: 1, burst: 3 },
          query: ctx.query.q, signal: ctx.signal, page, limit,
        }));
      },
    }),
  ),
  ...SAMPLES.map((s) =>
    defineProvider({
      definition: {
        id: s.id, name: s.name, tier: 'T4', cost: 'free_open', category: 'boutique',
        regions: [s.region], kinds: ['pc', 'part'], nativeFacets: ['q'],
        rateLimit: { rps: 1 }, notes: 'Example storefront for demo searches only.',
      },
      fixtureCount: 12,
    }),
  ),
];
