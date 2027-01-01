import { invalidLayout, rejectRow } from '../runtime/quality.js';
import type { RawListing, RateLimitConfig } from '@pc-scout/core';
import { providerFetchJson } from '../runtime/http.js';
import { decimal, offerId, stablePageKey } from './offer-fields.js';

interface ShopifyVariant {
  id: number | string;
  title?: string;
  price: string;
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

export async function fetchShopifyProducts(opts: ShopifySearchOpts): Promise<{
  items: RawListing[]; hasMore: boolean; cursorKey?: string;
}> {
  const limit = Math.max(1, Math.min(opts.limit ?? 100, 250));
  const url = `https://${opts.domain}/products.json?limit=${limit}&page=${opts.page ?? 1}`;
  const data = await providerFetchJson<{ products: ShopifyProduct[] }>(url, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, burst: opts.rateLimit.burst, signal: opts.signal,
  });
  if (!Array.isArray(data?.products)) invalidLayout('Invalid Shopify catalog response');
  const terms = opts.query?.trim().toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  const items: RawListing[] = [];
  for (const p of data.products) {
    const product = offerId(p?.id);
    // One candidate per variant. A missing variant collection counts as one unusable parent.
    const count = Array.isArray(p?.variants) && p.variants.length ? p.variants.length : 1;
    if (!product) { rejectRow('missing_id', count); continue; }
    if (typeof p.title !== 'string' || !p.title.trim()) { rejectRow('parse_drift', count); continue; }
    if (typeof p.handle !== 'string' || !p.handle.trim()) { rejectRow('invalid_link', count); continue; }
    if (!Array.isArray(p.variants) || !p.variants.length) { rejectRow('unsupported_layout'); continue; }
    for (const v of p.variants) {
      const variant = offerId(v?.id);
      const price = decimal(v?.price);
      if (!variant) { rejectRow('missing_id'); continue; }
      if (!price) { rejectRow('missing_price'); continue; }
      const label = typeof v.title === 'string' ? v.title.trim() : '';
      const title = label && !/^default title$/i.test(label) ? p.title + ' · ' + label : p.title;
      const key = [title, p.vendor, p.product_type, v.sku].join(' ').toLowerCase();
      if (!terms.every((term) => key.includes(term))) { rejectRow('query_mismatch'); continue; }
      const image = v.featured_image?.src;
      const barcode = typeof v.barcode === 'string' && /^(?:\d{8}|\d{12,14})$/.test(v.barcode) ? v.barcode : undefined;
      const sku = typeof v.sku === 'string' ? v.sku.trim() || undefined : undefined;
      items.push({
        externalId: product + ':' + variant,
        url: `https://${opts.domain}/products/${encodeURIComponent(p.handle)}?variant=${encodeURIComponent(variant)}`,
        title, description: typeof p.body_html === 'string' ? stripHtml(p.body_html) : undefined,
        images: [image, ...(Array.isArray(p.images) ? p.images.filter(Boolean) : [])],
        price, originalPrice: decimal(v.compare_at_price), currency: opts.currency,
        availability: v.available === true ? 'active' : undefined,
        quantity: v.available === false ? 0 : undefined,
        structured: { brand: p.vendor, category: p.product_type, sku },
        identifiers: { sku, gtin: barcode },
        seller: { name: opts.domain, type: 'retailer' },
      });
    }
  }
  return {
    items, hasMore: data.products.length >= limit,
    cursorKey: stablePageKey(data.products.map((p) => p?.id)),
  };
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}
