import type { RawListing, RateLimitConfig } from '@pc-scout/core';
import { decimal, offerId } from './offer-fields.js';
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
          if (Array.isArray(graph)) out.push(...graph.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object'));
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

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function values(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value];
}

function productUrl(value: unknown, fallback: string): string | undefined {
  try {
    const url = new URL(typeof value === 'string' && value ? value : fallback, fallback);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* Invalid links cannot support an offer. */ }
}

/** An AggregateOffer's low price may represent another seller or product variant. */
export function jsonLdToListings(node: Record<string, unknown>, pageUrl: string): RawListing[] {
  const title = typeof node.name === 'string' ? node.name.trim() : '';
  if (!title) return [];
  const offers = values(node.offers).flatMap((value) => {
    const offer = fields(value);
    return offer['@type'] === 'AggregateOffer' ? values(offer.offers).map(fields) : [offer];
  });
  const rows = new Map<string, RawListing>();
  for (const offer of offers) {
    const price = decimal(offer.price);
    const currency = typeof offer.priceCurrency === 'string' ? offer.priceCurrency.toUpperCase() : '';
    const url = productUrl(offer.url ?? node.url, pageUrl);
    if (!url || !price || !/^[A-Z]{3}$/.test(currency)) continue;
    const sku = offerId(offer.sku ?? node.sku);
    const mpn = offerId(offer.mpn ?? node.mpn);
    const gtin = offerId(offer.gtin ?? node.gtin14 ?? node.gtin13 ?? node.gtin12 ?? node.gtin8 ?? node.gtin);
    const brand = offerId(fields(node.brand).name ?? node.brand);
    const seller = offerId(fields(offer.seller).name ?? offer.seller);
    const id = offerId(offer['@id']) ?? sku ?? offerId(node.productID ?? node['@id']) ?? pageUrl;
    const externalId = JSON.stringify([id, seller ?? '', url, currency]);
    const availability = typeof offer.availability === 'string'
      ? offer.availability.trim().replace(/^https?:\/\/schema\.org\//i, '') : '';
    const condition = String(offer.itemCondition ?? node.itemCondition ?? '').split('/').pop()?.replace(/Condition$/i, '');
    const images = values(node.image).map((v) => offerId(fields(v).url ?? v))
      .filter((v): v is string => !!v).map((v) => productUrl(v, pageUrl));
    rows.set(externalId, {
      externalId, url, title, price, currency, condition: condition || undefined, images,
      description: typeof node.description === 'string' ? node.description : undefined,
      structured: { brand, sku, mpn }, identifiers: { sku, mpn, gtin },
      seller: { type: 'retailer', name: seller },
      availability: /^instock$/i.test(availability) ? 'active' : undefined,
      quantity: /^(outofstock|soldout|discontinued)$/i.test(availability) ? 0 : undefined,
    });
  }
  return [...rows.values()];
}

export function jsonLdToListing(node: Record<string, unknown>, pageUrl: string): RawListing | null {
  return jsonLdToListings(node, pageUrl)[0] ?? null;
}

interface ProductPage {
  url: string; providerId: string; rateLimit: RateLimitConfig; signal?: AbortSignal;
}

export async function fetchJsonLdListings(opts: ProductPage): Promise<RawListing[]> {
  const { text } = await providerFetch(opts.url, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, burst: opts.rateLimit.burst,
    checkRobots: true, signal: opts.signal, cacheTtlMs: 30 * 60_000,
  });
  return extractJsonLd(text).filter(isProduct).flatMap((node) => jsonLdToListings(node, opts.url));
}

export async function fetchJsonLdListing(opts: ProductPage): Promise<RawListing | null> {
  return (await fetchJsonLdListings(opts))[0] ?? null;
}
