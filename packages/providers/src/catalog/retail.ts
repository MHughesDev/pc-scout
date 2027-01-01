import { collectLittleBird } from '../transports/little-bird.js';
import { detectSystemType, offerCandidate, type Provider, type RawListing, type SearchContext } from '@pc-scout/core';
import { defineProvider, providerReadiness, scoutMode } from './define.js';
import { productHosts, retailAccess, type RetailProfile, type RetailGrant } from './retail-access.js';
import { retailProfiles } from './retail-profiles.js';
import { providerFetch } from '../runtime/http.js';
import { rejectRow } from '../runtime/quality.js';
import { collectBestBuy } from '../transports/best-buy.js';
import { collectWoot } from '../transports/woot.js';
import { parseMerchantFeed } from '../transports/merchant-feed.js';
import { collectShopifyProducts } from '../transports/shopify.js';
import { collectWooProducts } from '../transports/woocommerce.js';
import { fetchSitemapListings } from '../transports/sitemap.js';

const rateLimit = { rps: 1, burst: 1 };
const tiers = { merchant: 'T0', api: 'T1', woo: 'T4', shopify: 'T4', sitemap: 'T6' } as const;
const keys: Record<string, string> = { bestbuy: 'BESTBUY_API_KEY', woot: 'WOOT_API_KEY' };

export function retailProfile(id: string) {
  const profile = retailProfiles.find(p => p.id === id);
  if (!profile) throw new Error('Unknown retailer');
  return profile;
}

function productEvidence(id: string, row: RawListing): boolean {
  const { pathname, searchParams } = new URL(row.url);
  if (pathname === '/' || /^\/(?:search|login|redirect|cart|checkout)(?:\/|$)/i.test(pathname)) return false;
  switch (id) {
    case 'amazon-us': {
      const asin = /\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:\/|$)/i.exec(pathname)?.[1]?.toUpperCase();
      if (!asin) return false;
      row.identifiers = { ...row.identifiers, asin };
      return true;
    }
    case 'newegg':
    case 'newegg-ca': {
      const item = /\/p\/([A-Z0-9-]+)\/?$/i.exec(pathname)?.[1] ??
        (/^\/Product\/Product\.aspx$/i.test(pathname) && searchParams.get('Item'));
      if (!item || !/^[A-Z0-9-]{6,32}$/i.test(item)) return false;
      row.identifiers = { ...row.identifiers, sku: row.identifiers?.sku ?? item };
      return true;
    }
    case 'microcenter': return /^\/product\/\d+(?:\/|$)/i.test(pathname);
    case 'walmart': return /^\/ip\/(?:[^/]+\/)?\d+\/?$/i.test(pathname);
    case 'bhphoto': return /^\/c\/product\/\d+/i.test(pathname);
    case 'adorama': return /^\/[\w-]+\.html$/i.test(pathname);
    case 'aliexpress-us': return /^\/item\/\d+\.html$/i.test(pathname);
    case 'alibaba-us': return /^\/product-detail\/[^/]+_\d+\.html$/i.test(pathname);
    case 'temu-us': return /(?:-g-|\/g-)\d+\.html$/i.test(pathname) ||
      (pathname === '/goods.html' && /^\d+$/.test(searchParams.get('goods_id') ?? ''));
    default: return true;
  }
}

/** For authorized file imports as well as approved HTTPS feeds. An import
 * alone does not create a live observation, a permission or a verified date. */
export function retailSnapshot(id: string, text: string, query?: string, now = Date.now()) {
  const p = retailProfile(id);
  if (!p.routes.includes('merchant')) throw new Error('Retailer does not accept merchant files');
  return parseMerchantFeed(text, {
    allowedHosts: productHosts(p), currency: p.currency, region: p.region, query, now,
    seller: p.marketplace ? undefined : p.name, marketplace: p.marketplace, requireSingleUnit: p.id === 'alibaba-us',
  }).filter(row => {
    if (productEvidence(p.id, row)) return true;
    rejectRow('invalid_link');
    return false;
  });
}

function prefix(value: string): RegExp {
  // Grant validation only permits alphanumeric path components, dots, - and _.
  return new RegExp('^' + value.replaceAll('.', '\\.'));
}

async function collect(profile: RetailProfile, grant: RetailGrant, ctx: SearchContext) {
  if (grant.until <= Date.now()) throw new Error('Retail permission expired');
  const remaining = Math.min(2_147_483_647, grant.until - Date.now(), ctx.budgetMs);
  if (remaining <= 0) throw new Error('Retail request window closed');
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(Math.floor(remaining))]);
  const scoped = { ...ctx, signal };
  const { id, currency, region } = profile;
  const store = { domain: grant.host, currency, providerId: id, rateLimit };
  const url = 'https://' + grant.host + (grant.path ?? '');
  switch (grant.route) {
    case 'api':
      if (id === 'littlebird-au') return collectLittleBird(scoped);
      if (id === 'bestbuy') return collectBestBuy(scoped);
      if (id === 'woot') return collectWoot(scoped);
      throw new Error('Unknown retail API');
    case 'shopify': return collectShopifyProducts(scoped, store);
    case 'woo': return collectWooProducts(scoped, store);
    case 'sitemap': return fetchSitemapListings(scoped, {
      ...store, region, sitemapUrl: url, productPath: prefix(grant.products!),
      sitemapPath: grant.children ? prefix(grant.children) : undefined,
    });
    case 'merchant': {
      const { text } = await providerFetch(url, {
        providerId: id, ...rateLimit, signal, strictOrigin: true, checkRobots: true,
      });
      const rows = retailSnapshot(id, text, ctx.query.q, ctx.now());
      if (ctx.query.shipsTo && ctx.query.shipsTo !== region) {
        for (const row of rows) row.shippingCost = undefined;
      }
      return rows;
    }
  }
}

/** Do not let the requested mode alone turn a kit into a whole machine.
 * Complete-system evidence comes from the title, not shared option prose. */
export function retailKind(row: RawListing): 'part' | 'pc' {
  if (row.systemType) return 'pc';
  const title = row.title;
  if (row.category || !detectSystemType(title)) return 'part';
  if (/\b(?:s[o-]?dimm|udimm|rdimm|memory kit|ram kit|laptop memory|desktop memory|replacement|upgrade kit|drive enclosure|cooling fan|laptop charger|screen protector|pc case|tower case|case fan|nas hard drive|nas hdd|all.in.one (?:liquid|cooler))\b/i.test(title)
      || /\b(?:for|compatible with)\s+(?:a |an )?(?:gaming |desktop |apple )?(?:pc|laptop|macbook|notebook|workstation|nas)\b/i.test(title)) return 'part';
  return 'pc';
}

export function retailProvider(id: string, config = process.env.PC_SCOUT_RETAIL_ROUTES): Provider {
  const profile = retailProfile(id);
  const access = retailAccess(profile, config);
  const grant = access.state === 'approved' ? access.grant : undefined;
  const key = keys[id];
  const provider = defineProvider({
    definition: {
      id, name: profile.name, category: profile.group, tier: tiers[grant?.route ?? profile.routes[0]!],
      cost: key ? 'free_key' : 'free_open', regions: [profile.region], currency: profile.currency,
      kinds: id === 'littlebird-au' ? ['part'] : ['pc', 'part'],
      ...(id === 'littlebird-au' && { requiresKeyword: true, listingTypes: ['fixed' as const],
        categories: ['storage', 'external_storage', 'keyboard', 'mouse', 'monitor', 'networking',
          'webcam', 'headset', 'microphone', 'speakers'] as import('@pc-scout/core').PartCategory[] }),
      nativeFacets: id === 'littlebird-au' || id === 'bestbuy' || grant?.route === 'woo' ? ['q'] : [],
      rateLimit: id === 'littlebird-au' ? { rps: 0.75, burst: 1 } : rateLimit, homepage: 'https://' + profile.domain + '/',
      credentials: key ? { env: [key], howTo: 'Request an approved developer key and data retention rights.', free: true } : undefined,
      notes: 'Retail access ' + access.state + '. Routes: ' + profile.routes.join(', ') + '. Live validation is separate.',
    },
    fixtureCount: 15,
    fetch: grant ? async ctx => (await collect(profile, grant, ctx)).filter(row => {
      if (retailKind(row) === ctx.query.mode) return true;
      rejectRow('query_mismatch');
      return false;
    }) : undefined,
  });
  // A long-running server must stop scheduling the route after expiry.
  if (grant) Object.defineProperty(provider.definition, 'hasLiveFetch', { enumerable: true, get: () => grant.until > Date.now() });
  // The generic probe defaults to PC mode and counts sold-out rows.
  // Use an explicit parts query and the same gated, capped search as the engine.
  provider.probe = async signal => {
    const tier = provider.definition.tier;
    const ready = providerReadiness(provider);
    if (ready !== 'ready') return { ok: false, tier, state: ready };
    if (scoutMode() !== 'live') return { ok: false, tier, state: 'unprobed' };
    try {
      const result = await provider.search({
        query: { mode: 'part', q: id === 'littlebird-au' ? 'WS-27379' : 'DDR5' }, limit: 10, budgetMs: 8000, signal, now: Date.now, log: () => {},
      });
      const received = result.rawReceived ?? result.listings.length;
      const usable = result.listings.filter(row => offerCandidate(row)).length;
      return { ok: usable > 0, tier, state: usable ? 'usable' : received ? 'rejected' : 'empty', received, usable,
        ...(result.truncated ? { detail: 'partial' } : {}) };
    } catch { return { ok: false, tier, state: 'failed' }; }
  };
  return provider;
}
