import { canonicalGtin, knownCurrency, type RawListing, type RateLimitConfig, type SearchContext } from '@pc-scout/core';
import { collectPages, type NumberedPage } from '../runtime/pages.js';
import { countQuality, invalidLayout, rejectRow } from '../runtime/quality.js';
import { providerFetch } from '../runtime/http.js';
import { offerId, stablePageKey, publicProductLink } from './offer-fields.js';

export interface WooProduct {
  id: number; name: string; description?: string; permalink: string;
  sku?: string; type?: string; is_purchasable?: boolean; is_password_protected?: boolean;
  global_unique_id?: string; variation?: string; variations?: Array<{ id: number } | number>;
  images?: Array<{ src: string }>;
  prices: {
    price: string; currency_minor_unit: number; currency_code: string; regular_price?: string;
    price_range?: unknown;
  };
  is_in_stock?: boolean; is_on_backorder?: boolean; low_stock_remaining?: number | null; on_sale?: boolean;
}

interface WooSearchOpts {
  domain: string; providerId: string; rateLimit: RateLimitConfig; currency?: string;
  query?: string; page?: number; perPage?: number; signal?: AbortSignal;
}

function minorUnits(value: unknown, digits: number) {
  if (!Number.isInteger(digits) || digits < 0 || digits > 4 || typeof value !== 'string' || !/^\d+$/.test(value)) return;
  const cents = Number(value);
  if (Number.isSafeInteger(cents)) return cents / 10 ** digits;
}

function productId(value: unknown): string | undefined {
  const id = offerId(value);
  if (id && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))) return id;
}

function productLink(value: unknown, origin: string) {
  if (typeof value !== 'string' || !value.trim()) return;
  try {
    const url = new URL(value, origin);
    if (url.origin === origin && !url.username && !url.password && (url.pathname !== '/' || /^\d+$/.test(url.searchParams.get('p') ?? ''))) {
      return publicProductLink(url);
    }
  } catch { /* Reject just this product. */ }
}

/** Page and variation reads share the same deadline, offer cap and five-page
 * budget. Only use numeric IDs declared by the catalog, never remote links. */
export async function collectWooProducts(ctx: SearchContext, store: {
  domain: string; providerId: string; rateLimit: RateLimitConfig; currency: string;
}) {
  const queued = new Set<string>();
  const pending: string[] = [];
  let catalogPage = 0;
  let moreCatalog = true;
  let batch: { ids: string[]; missing: Set<string>; page: number } | undefined;
  let incomplete = false;
  try {
    return await collectPages(ctx, async (_page, size) => {
      if (!batch && pending.length) {
        const ids = pending.splice(0, 100);
        batch = { ids, missing: new Set(ids), page: 1 };
      }
      const children = batch?.ids ?? [];
      const page = await readWooPage({
        ...store, signal: ctx.signal, page: batch ? batch.page : ++catalogPage,
        query: batch ? undefined : ctx.query.q, perPage: batch ? children.length : size,
      }, children, (id) => {
        if (queued.has(id)) return;
        // Keep the local continuation bounded even on huge or repeated parents.
        if (queued.size === 401) { countQuality('capped'); incomplete = true; return; }
        pending.push(id);
        queued.add(id);
      }, batch?.missing);
      if (!batch) moreCatalog = page.hasMore;
      else if (!batch.missing.size) batch = undefined;
      else if (page.childContinuation) batch.page++;
      else {
        countQuality('capped', batch.missing.size);
        incomplete = true;
        batch = undefined;
      }
      return { ...page, hasMore: moreCatalog || !!batch || pending.length > 0 };
    });
  } finally {
    const unvisited = pending.length + (batch?.missing.size ?? 0);
    if (unvisited) countQuality('capped', unvisited);
    if (unvisited || incomplete) ctx.progress?.({ phase: 'partial' });
  }
}

export function fetchWooProducts(opts: WooSearchOpts): Promise<NumberedPage> {
  return readWooPage(opts, []);
}

async function readWooPage(opts: WooSearchOpts, children: string[], enqueue?: (id: string) => void,
  missing?: Set<string>): Promise<NumberedPage & { childContinuation: boolean }> {
  if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(opts.domain)) throw new Error('Invalid catalog host');
  const origin = 'https://' + opts.domain;
  const perPage = Math.max(1, Math.min(opts.perPage ?? 50, 100));
  const params = new URLSearchParams({ per_page: String(perPage), page: String(opts.page ?? 1) });
  if (opts.query) params.set('search', opts.query);
  if (children.length) {
    params.set('type', 'variation');
    params.set('include', children.join(','));
  }
  const { text, headers } = await providerFetch(origin + '/wp-json/wc/store/v1/products?' + params, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, burst: opts.rateLimit.burst, signal: opts.signal,
    checkRobots: true, strictOrigin: true,
  });
  let products: WooProduct[];
  try { products = JSON.parse(text); }
  catch { invalidLayout('Invalid WooCommerce JSON', 'parse_drift'); }
  if (!Array.isArray(products)) invalidLayout('Invalid WooCommerce catalog response');
  const items: RawListing[] = [];
  for (const p of products) {
    const id = productId(p?.id);
    if (!id) { rejectRow('missing_id'); continue; }
    if (p.type === 'variation') missing?.delete(id);
    if (p.is_password_protected === true) { rejectRow('not_offer'); continue; }
    if (children.length && (p.type !== 'variation' || !children.includes(id))) {
      rejectRow('unsupported_layout'); continue;
    }
    // A variable parent's price is not an offer for any particular configuration.
    if (p.type === 'variable' || (Array.isArray(p.variations) && p.variations.length > 0)) {
      let discovered = false;
      if (enqueue && !children.length && Array.isArray(p.variations)) {
        for (const child of p.variations) {
          const childId = productId(typeof child === 'object' ? child?.id : child);
          if (!childId || childId === id) continue;
          enqueue(childId);
          discovered = true;
        }
      }
      rejectRow(discovered ? 'not_offer' : 'unsupported_layout');
      continue;
    }
    if ((p.type && !['simple', 'variation'].includes(p.type)) || p.prices?.price_range) {
      rejectRow('unsupported_layout'); continue;
    }
    if (typeof p.name !== 'string' || !p.name.trim()) { rejectRow('parse_drift'); continue; }
    const url = productLink(p.permalink, origin);
    if (!url) { rejectRow('invalid_link'); continue; }
    const prices = p.prices;
    if (!prices) { rejectRow('missing_price'); continue; }
    const currency = prices.currency_code;
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || !knownCurrency(currency)
        || (opts.currency !== undefined && opts.currency !== currency)) {
      rejectRow('invalid_currency'); continue;
    }
    const price = minorUnits(prices.price, prices.currency_minor_unit);
    if (!price) { rejectRow('missing_price'); continue; }
    const regular = minorUnits(prices.regular_price, prices.currency_minor_unit);
    const label = typeof p.variation === 'string' ? p.variation.trim() : '';
    const sku = typeof p.sku === 'string' ? p.sku.trim() || undefined : undefined;
    const gtin = typeof p.global_unique_id === 'string' && canonicalGtin(p.global_unique_id) ? p.global_unique_id : undefined;
    const remaining = p.low_stock_remaining;
    const unavailable = p.is_in_stock === false || p.is_purchasable === false || p.is_on_backorder === true || remaining === 0;
    const active = !unavailable && p.is_in_stock === true && p.is_purchasable === true;
    items.push({
      externalId: id, url, title: label && !p.name.includes(label) ? p.name + ' · ' + label : p.name,
      description: typeof p.description === 'string' ? p.description.replace(/<[^>]+>/g, ' ').trim() : undefined,
      images: Array.isArray(p.images) ? p.images.map((i) => typeof i?.src === 'string' ? i.src : undefined) : [],
      price, originalPrice: p.on_sale !== false && regular && regular > price ? regular : undefined,
      currency, identifiers: { sku, gtin },
      availability: active ? 'active' : undefined,
      quantity: unavailable ? 0 : (active && remaining && remaining > 0 && Number.isSafeInteger(remaining)) ? remaining : undefined,
      seller: { name: opts.domain, type: 'retailer' },
    });
  }
  const pages = Number(headers.get('x-wp-totalpages'));
  const hasMore = Number.isSafeInteger(pages) && pages > 0 ? (opts.page ?? 1) < pages : products.length >= perPage;
  const childContinuation = products.length > 0 && Number.isSafeInteger(pages) && pages > (opts.page ?? 1);
  const signature = stablePageKey(products.map(p => p?.id));
  return { items, hasMore, childContinuation,
    cursorKey: signature && (children.length ? 'variations:' : 'parents:') + signature };
}
