import type { RawListing, RateLimitConfig } from '@pc-scout/core';
import { providerFetchJson } from '../runtime/http.js';

/** WooCommerce Store API — public on any Woo shop that hasn't disabled it. */
export interface WooProduct {
  id: number; name: string; description?: string; permalink: string;
  images?: Array<{ src: string }>;
  prices: { price: string; currency_minor_unit: number; currency_code: string; regular_price?: string };
  is_in_stock?: boolean;
}

export async function fetchWooProducts(opts: {
  domain: string; providerId: string; rateLimit: RateLimitConfig; query?: string; page?: number; perPage?: number; signal?: AbortSignal;
}): Promise<{ items: RawListing[]; hasMore: boolean }> {
  const perPage = Math.min(opts.perPage ?? 50, 100);
  const params = new URLSearchParams({ per_page: String(perPage), page: String(opts.page ?? 1) });
  if (opts.query) params.set('search', opts.query);
  const url = `https://${opts.domain}/wp-json/wc/store/v1/products?${params}`;
  const products = await providerFetchJson<WooProduct[]>(url, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, burst: opts.rateLimit.burst, signal: opts.signal,
  });
  const items: RawListing[] = products.map((p) => {
    const scale = 10 ** p.prices.currency_minor_unit;
    return {
      externalId: String(p.id),
      url: p.permalink,
      title: p.name,
      description: p.description?.replace(/<[^>]+>/g, ' ').trim(),
      images: p.images?.map((i) => ({ url: i.src })),
      price: Number(p.prices.price) / scale,
      originalPrice: p.prices.regular_price ? Number(p.prices.regular_price) / scale : undefined,
      currency: p.prices.currency_code,
      seller: { name: opts.domain, type: 'retailer' },
    };
  });
  return { items, hasMore: products.length === perPage };
}
