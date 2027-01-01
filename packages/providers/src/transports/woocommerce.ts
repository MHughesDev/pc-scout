import { invalidLayout, rejectRow } from '../runtime/quality.js';
import type { RawListing, RateLimitConfig } from '@pc-scout/core';
import { providerFetchJson } from '../runtime/http.js';
import { offerId, stablePageKey } from './offer-fields.js';

export interface WooProduct {
  id: number; name: string; description?: string; permalink: string;
  sku?: string; type?: string; is_purchasable?: boolean;
  images?: Array<{ src: string }>;
  prices: {
    price: string; currency_minor_unit: number; currency_code: string; regular_price?: string;
    price_range?: unknown;
  };
  is_in_stock?: boolean;
}

function minorUnits(value: unknown, digits: number) {
  if (!Number.isInteger(digits) || digits < 0 || digits > 4 || typeof value !== 'string' || !/^\d+$/.test(value)) return;
  const cents = Number(value);
  if (Number.isSafeInteger(cents)) return cents / 10 ** digits;
}

export async function fetchWooProducts(opts: {
  domain: string; providerId: string; rateLimit: RateLimitConfig; query?: string; page?: number; perPage?: number; signal?: AbortSignal;
}): Promise<{ items: RawListing[]; hasMore: boolean; cursorKey?: string }> {
  const perPage = Math.max(1, Math.min(opts.perPage ?? 50, 100));
  const params = new URLSearchParams({ per_page: String(perPage), page: String(opts.page ?? 1) });
  if (opts.query) params.set('search', opts.query);
  const url = `https://${opts.domain}/wp-json/wc/store/v1/products?${params}`;
  const products = await providerFetchJson<WooProduct[]>(url, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, burst: opts.rateLimit.burst, signal: opts.signal,
  });
  if (!Array.isArray(products)) invalidLayout('Invalid WooCommerce catalog response');
  const items: RawListing[] = [];
  for (const p of products) {
    const id = offerId(p?.id);
    // A variable parent's lowest price does not identify a specific variant.
    if (!id) { rejectRow('missing_id'); continue; }
    if (!p.name) { rejectRow('parse_drift'); continue; }
    if (!p.permalink) { rejectRow('invalid_link'); continue; }
    if (p.type === 'variable' || p.prices?.price_range) { rejectRow('unsupported_layout'); continue; }
    const prices = p.prices;
    if (!prices) { rejectRow('missing_price'); continue; }
    if (!/^[A-Z]{3}$/.test(prices.currency_code)) { rejectRow('invalid_currency'); continue; }
    const price = minorUnits(prices.price, prices.currency_minor_unit);
    if (!price) { rejectRow('missing_price'); continue; }
    items.push({
      externalId: id, url: p.permalink, title: p.name,
      description: typeof p.description === 'string' ? p.description.replace(/<[^>]+>/g, ' ').trim() : undefined,
      images: Array.isArray(p.images) ? p.images.map((i) => i?.src) : [],
      price, originalPrice: minorUnits(prices.regular_price, prices.currency_minor_unit),
      currency: prices.currency_code, identifiers: { sku: p.sku },
      availability: p.is_in_stock === true && p.is_purchasable === true ? 'active' : undefined,
      quantity: p.is_in_stock === false || p.is_purchasable === false ? 0 : undefined,
      seller: { name: opts.domain, type: 'retailer' },
    });
  }
  return { items, hasMore: products.length >= perPage, cursorKey: stablePageKey(products.map((p) => p?.id)) };
}
