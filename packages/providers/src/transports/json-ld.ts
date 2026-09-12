import type { RawListing, RateLimitConfig } from '@pc-scout/core';
import { providerFetch } from '../runtime/http.js';

/** Extracts schema.org Product/Offer blocks embedded in a PDP (T6). Universal fallback. */
export function extractJsonLd(html: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    try {
      const parsed: unknown = JSON.parse(m[1]!.trim());
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of arr) {
        if (item && typeof item === 'object') {
          const graph = (item as Record<string, unknown>)['@graph'];
          if (Array.isArray(graph)) out.push(...(graph as Array<Record<string, unknown>>));
          else out.push(item as Record<string, unknown>);
        }
      }
    } catch {
      // malformed JSON-LD is common; skip that block only
    }
  }
  return out;
}

function isProduct(node: Record<string, unknown>): boolean {
  const type = node['@type'];
  return type === 'Product' || (Array.isArray(type) && type.includes('Product'));
}

export function jsonLdToListing(node: Record<string, unknown>, pageUrl: string): RawListing | null {
  const title = String(node.name ?? '');
  if (!title) return null;
  const offers = node.offers as Record<string, unknown> | Record<string, unknown>[] | undefined;
  const offer = Array.isArray(offers) ? offers[0] : offers;
  const price = offer?.price ?? offer?.lowPrice;
  const currency = (offer?.priceCurrency as string) ?? 'USD';
  const images = node.image ? (Array.isArray(node.image) ? node.image : [node.image]) : [];
  const brand = typeof node.brand === 'object' ? (node.brand as Record<string, unknown>)?.name : node.brand;
  const sku = node.sku ?? node.mpn;
  const availability = String(offer?.availability ?? '');

  return {
    externalId: String(node.sku ?? node.productID ?? node['@id'] ?? pageUrl),
    url: (offer?.url as string) ?? pageUrl,
    title,
    description: typeof node.description === 'string' ? node.description : undefined,
    images: images.map((i) => (typeof i === 'string' ? i : (i as Record<string, unknown>)?.url as string)).filter(Boolean),
    price: price !== undefined ? Number(price) : undefined,
    currency,
    structured: { brand: brand as string | undefined, sku: sku as string | undefined },
    identifiers: { mpn: node.mpn as string | undefined, gtin: (node.gtin13 ?? node.gtin ?? node.gtin8) as string | undefined, sku: sku as string | undefined },
    seller: { type: 'retailer' },
    quantity: /outofstock/i.test(availability) ? 0 : undefined,
  };
}

export async function fetchJsonLdListing(opts: {
  url: string; providerId: string; rateLimit: RateLimitConfig; signal?: AbortSignal;
}): Promise<RawListing | null> {
  const { text } = await providerFetch(opts.url, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, burst: opts.rateLimit.burst,
    checkRobots: true, signal: opts.signal, cacheTtlMs: 30 * 60_000,
  });
  const nodes = extractJsonLd(text).filter(isProduct);
  return nodes[0] ? jsonLdToListing(nodes[0], opts.url) : null;
}
