import type { RawListing } from '@pc-scout/core';
import { providerFetchJson } from '../runtime/http.js';
import type { RateLimitConfig } from '@pc-scout/core';

/**
 * Shopify's public `/products.json` is enabled by default on almost every
 * storefront. One adapter here = every Shopify store in the catalog. Free,
 * structured, paginated, zero credentials.
 */
export interface ShopifyProduct {
  id: number; title: string; body_html?: string; vendor?: string; product_type?: string;
  handle: string; images?: Array<{ src: string; width?: number; height?: number }>;
  variants: Array<{ id: number; price: string; compare_at_price?: string | null; available?: boolean; sku?: string }>;
}

export interface ShopifySearchOpts {
  domain: string; // e.g. "my-shop.com" (no protocol)
  providerId: string;
  rateLimit: RateLimitConfig;
  query?: string;
  page?: number;
  limit?: number;
  signal?: AbortSignal;
}

export async function fetchShopifyProducts(opts: ShopifySearchOpts): Promise<{ items: RawListing[]; hasMore: boolean }> {
  const limit = Math.min(opts.limit ?? 100, 250);
  const url = `https://${opts.domain}/products.json?limit=${limit}&page=${opts.page ?? 1}`;
  const data = await providerFetchJson<{ products: ShopifyProduct[] }>(url, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, burst: opts.rateLimit.burst, signal: opts.signal,
  });
  const q = opts.query?.toLowerCase();
  const products = q
    ? data.products.filter((p) => p.title.toLowerCase().includes(q) || p.product_type?.toLowerCase().includes(q))
    : data.products;

  const items: RawListing[] = products.map((p) => {
    const variant = p.variants.find((v) => v.available) ?? p.variants[0];
    return {
      externalId: String(p.id),
      url: `https://${opts.domain}/products/${p.handle}`,
      title: p.title,
      description: stripHtml(p.body_html),
      images: p.images?.map((i) => ({ url: i.src, width: i.width, height: i.height })),
      price: variant ? Number(variant.price) : undefined,
      originalPrice: variant?.compare_at_price ? Number(variant.compare_at_price) : undefined,
      structured: { brand: p.vendor, category: p.product_type, sku: variant?.sku },
      seller: { name: opts.domain, type: 'retailer' },
    };
  });
  return { items, hasMore: data.products.length === limit };
}

function stripHtml(html?: string): string | undefined {
  return html?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}
