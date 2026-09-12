import { defineProvider } from './define.js';
import { fetchShopifyProducts } from '../transports/shopify.js';
import { fetchWooProducts } from '../transports/woocommerce.js';

/**
 * The free-reach engine (docs/SPEC.md §2.2): one Shopify/Woo adapter, and
 * every store below becomes a fully independent, structured, zero-credential
 * provider. Adding another store is a one-line entry, not a new adapter.
 */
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
  { id: 'shop-blackview', name: 'Modding & repair shop (sample)', domain: 'jonsplumbingsupply-pc.myshopify.com', region: 'US' },
];

const WOO_STORES: Array<{ id: string; name: string; domain: string; region: string }> = [
  { id: 'woo-pc-repair-shop', name: 'Local PC Repair Co-op (sample)', domain: 'example-pc-repair.com', region: 'US' },
  { id: 'woo-refurb-shop-uk', name: 'UK Refurb Shop (sample)', domain: 'example-refurb.co.uk', region: 'GB' },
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
        const { items } = await fetchShopifyProducts({
          domain: s.domain, providerId: s.id, rateLimit: { rps: 1, burst: 3 }, query: ctx.query.q, signal: ctx.signal,
        });
        return items;
      },
    }),
  ),
  ...WOO_STORES.map((s) =>
    defineProvider({
      definition: {
        id: s.id, name: s.name, tier: 'T4', cost: 'free_open', category: 'boutique',
        regions: [s.region], kinds: ['pc', 'part'], nativeFacets: ['q'],
        rateLimit: { rps: 1, burst: 3 }, notes: 'WooCommerce Store API endpoint.',
      },
      fixtureCount: 12,
      async fetch(ctx) {
        const { items } = await fetchWooProducts({
          domain: s.domain, providerId: s.id, rateLimit: { rps: 1, burst: 3 }, query: ctx.query.q, signal: ctx.signal,
        });
        return items;
      },
    }),
  ),
];
