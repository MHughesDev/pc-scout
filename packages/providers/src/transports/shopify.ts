import { invalidLayout, rejectRow } from '../runtime/quality.js';
import { collectPages } from '../runtime/pages.js';
import { canonicalGtin, knownCurrency, type RawListing, type RateLimitConfig, type SearchContext } from '@pc-scout/core';
import { providerFetchJson } from '../runtime/http.js';
import { decimal, offerId, stablePageKey } from './offer-fields.js';

interface ShopifyVariant {
  id: number | string;
  title?: string;
  price: string;
  currency?: string;
  option1?: string;
  option2?: string;
  option3?: string;
  inventory_quantity?: number;
  inventory_management?: string | null;
  requires_selling_plan?: boolean;
  compare_at_price?: string | null;
  available?: boolean;
  sku?: string;
  barcode?: string;
  featured_image?: { src: string };
}

export interface ShopifyProduct {
  id: number | string;
  title: string;
  body_html?: string;
  currency?: string;
  vendor?: string;
  product_type?: string;
  handle: string;
  images?: Array<{ src: string; width?: number; height?: number }>;
  variants: ShopifyVariant[];
}

export interface ShopifySearchOpts {
  domain: string;
  providerId: string;
  rateLimit: RateLimitConfig;
  query?: string;
  page?: number;
  limit?: number;
  signal?: AbortSignal;
  /** Currency of this store's products feed, independent of the user's display currency. */
  currency?: string;
}

/** Only use a catalog-approved /products.json route with verified major-unit
 * decimal strings. Shopify Ajax .js and Liquid use different money formats. */
export function collectShopifyProducts(ctx: SearchContext, store: {
  domain: string; providerId: string; rateLimit: RateLimitConfig; currency: string;
}) {
  const prior = new Map<string, RawListing>();
  return collectPages(ctx, async (page, limit) => {
    const result = await fetchShopifyProducts({
      ...store, page, limit, signal: ctx.signal, query: ctx.query.q,
    });
    if (result.incomplete) ctx.progress?.({ phase: 'partial' });
    for (const item of result.items) {
      const first = prior.get(item.externalId);
      if (!first) prior.set(item.externalId, item);
      else if (first.price !== item.price || first.availability !== item.availability || first.quantity !== item.quantity)
        ctx.progress?.({ phase: 'partial' });
    }
    return result;
  });
}

function clean(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

export async function fetchShopifyProducts(opts: ShopifySearchOpts): Promise<{
  items: RawListing[]; hasMore: boolean; cursorKey?: string; incomplete?: boolean;
}> {
  if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(opts.domain)) throw new Error('Invalid catalog host');
  const limit = Math.max(1, Math.min(opts.limit ?? 100, 250));
  const url = `https://${opts.domain}/products.json?limit=${limit}&page=${opts.page ?? 1}`;
  const data = await providerFetchJson<{ products: ShopifyProduct[]; currency?: string }>(url, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, burst: opts.rateLimit.burst, signal: opts.signal,
    checkRobots: true, strictOrigin: true,
  });
  if (!Array.isArray(data?.products)) invalidLayout('Invalid Shopify catalog response');
  const terms = opts.query?.trim().toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  const items: RawListing[] = [];
  let incomplete = false;
  for (const p of data.products) {
    const product = offerId(p?.id);
    // One candidate per variant. A missing variant collection counts as one unusable parent.
    const count = Array.isArray(p?.variants) && p.variants.length ? p.variants.length : 1;
    if (!product || !/^[1-9]\d*$/.test(product)) { rejectRow('missing_id', count); continue; }
    if (typeof p.title !== 'string' || !p.title.trim()) { rejectRow('parse_drift', count); continue; }
    if (typeof p.handle !== 'string' || !/^[\p{L}\p{N}_-]+$/u.test(p.handle)) { rejectRow('invalid_link', count); continue; }
    if (!Array.isArray(p.variants) || !p.variants.length) { incomplete = true; rejectRow('unsupported_layout'); continue; }
    // A large array can itself be capped. Do not request another protocol or
    // infer that absent options disappeared from a previous edition.
    if (p.variants.length >= 250) incomplete = true;
    for (const v of p.variants) {
      const variant = offerId(v?.id);
      if (!variant || !/^[1-9]\d*$/.test(variant)) { rejectRow('missing_id'); continue; }
      if (v.requires_selling_plan === true) { rejectRow('not_offer'); continue; }
      const currency = opts.currency ?? data.currency ?? p.currency ?? v.currency;
      if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || !knownCurrency(currency)
        || [data.currency, p.currency, v.currency].some((c) => c !== undefined && c !== currency)) {
        rejectRow('invalid_currency'); continue;
      }
      const price = typeof v.price === 'string' ? decimal(v.price) : undefined;
      if (!price) { rejectRow('missing_price'); continue; }
      const compare = typeof v.compare_at_price === 'string' ? decimal(v.compare_at_price) : undefined;
      const label = clean(v.title) ?? [v.option1, v.option2, v.option3].map(clean).filter(Boolean).join(' / ');
      const title = label && !/^default title$/i.test(label) ? p.title + ' · ' + label : p.title;
      const sku = clean(v.sku);
      const barcode = clean(v.barcode);
      const gtin = barcode && canonicalGtin(barcode) ? barcode : undefined;
      const brand = clean(p.vendor);
      const category = clean(p.product_type);
      const key = [title, brand, category, sku, gtin].join(' ').toLowerCase();
      if (!terms.every((term) => key.includes(term))) { rejectRow('query_mismatch'); continue; }
      // Without inventory management the quantity field can represent units sold.
      const tracked = clean(v.inventory_management) && Number.isSafeInteger(v.inventory_quantity)
        ? v.inventory_quantity : undefined;
      const unavailable = v.available === false || (tracked !== undefined && tracked <= 0);
      items.push({
        externalId: product + ':' + variant,
        url: `https://${opts.domain}/products/${encodeURIComponent(p.handle)}?variant=${encodeURIComponent(variant)}`,
        // A shared description can contain the specs of an entirely different kit.
        title, description: p.variants.length === 1 && typeof p.body_html === 'string' ? stripHtml(p.body_html) : undefined,
        images: [clean(v.featured_image?.src), ...(Array.isArray(p.images) ? p.images.map((i) => clean(i?.src)) : [])],
        price, originalPrice: compare && compare > price ? compare : undefined, currency,
        availability: !unavailable && v.available === true ? 'active' : undefined,
        quantity: unavailable ? 0 : tracked,
        structured: { brand, category, sku },
        identifiers: { sku, gtin },
        seller: { name: opts.domain, type: 'retailer' },
      });
    }
  }
  return {
    items, incomplete, hasMore: data.products.length >= limit,
    cursorKey: stablePageKey(data.products.flatMap((p) =>
      Array.isArray(p?.variants) && p.variants.length
        ? p.variants.map((v) => offerId(p.id) + ':' + offerId(v?.id))
        : [p?.id])),
  };
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}
