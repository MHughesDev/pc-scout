import { canonicalGtin, detectPartCategory, publicTerm, type RawListing, type SearchContext } from '@pc-scout/core';
import { providerFetch } from '../runtime/http.js';
import { countQuality, invalidLayout, rejectRow } from '../runtime/quality.js';

const origin = 'https://littlebirdelectronics.com.au';
const endpoint = origin + '/public-api/v1/products';
const sample = 25;
const detailLimit = 8;
const code = (x: unknown) => typeof x === 'string' && /^[a-z0-9][a-z0-9._/+ -]{0,78}$/i.test(x) ? x.trim() : undefined;
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const handle = (x: unknown): x is string => typeof x === 'string' && /^[a-z0-9][a-z0-9-]{0,198}$/.test(x);
const money = (x: unknown): x is number => typeof x === 'number' && x > 0 && x <= 1e7 && Math.round(x * 100) / 100 === x;
const integer = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;

function categoryFor(title: string, summary = false) {
  if (/\b(adapter|adaptor|cable|enclosure|converter|hat|breakout|case for|holder|socket|reader)\b/i.test(title)) return;
  if (/\b(?:ssd|solid state drive|nvme|hdd)\b/i.test(title) && (summary || /\b\d+\s*(?:gb|tb)\b/i.test(title))) {
    if (/\bkit\b/i.test(title)) return;
    return /\b(?:portable|external)\b/i.test(title) ? 'external_storage' : 'storage';
  }
  const kind = detectPartCategory(title);
  return kind && ['keyboard','mouse','monitor','networking','webcam','headset','microphone','speakers'].includes(kind)
    ? kind : undefined;
}

/** Product summaries only direct us to a bounded set of variant documents.
 * Never assign the group's starting price, any-stock flag or SKU to an option. */
export function birdVariants(input: unknown, expected: { handle: string; count: number }, ctx: SearchContext) {
  const p = object(input) ? input.product : undefined;
  if (!object(p) || p.handle !== expected.handle || !handle(p.handle) ||
      p.url !== '/products/' + p.handle || !Array.isArray(p.variants) ||
      !p.variants.length || p.variants.length !== expected.count || p.variants.length > 100 ||
      typeof p.in_stock !== 'boolean' || p.in_stock !== p.variants.some(v => v?.in_stock === true)) {
    invalidLayout('Product identity, stock or variant count changed');
  }
  const base = publicTerm(p.title);
  const brand = publicTerm(p.vendor);
  const multiple = p.variants.length > 1;
  const rows: RawListing[] = [];
  for (const v of p.variants) {
    const option = publicTerm(v?.title);
    const named = option && !/^default(?: title)?$/i.test(option);
    if (!base || !object(v) || !integer(v.id) || !v.id || !code(v.sku) || multiple && !named ||
        typeof v.in_stock !== 'boolean' || !integer(v.available_quantity) ||
        v.in_stock !== (v.available_quantity > 0)) {
      rejectRow('parse_drift'); continue;
    }
    if (!money(v.price) || v.price_currency !== 'AUD') { rejectRow('missing_price'); continue; }
    const title = named ? base + ' · ' + option : base;
    const category = categoryFor(title);
    if (!category || ctx.query.mode !== 'part' || (ctx.query.category && ctx.query.category !== category)) {
      rejectRow('query_mismatch'); continue;
    }
    // Ambiguous ranges are never assigned a capacity from their first number.
    if (category.endsWith('storage') && new Set([...title.matchAll(/\b(\d+\s*(?:gb|tb))\b/gi)]
        .map(m => m[1]!.replace(/\s/g, '').toUpperCase())).size !== 1) {
      rejectRow('parse_drift'); continue;
    }
    const mpn = code(v.mpn);
    const gtin = typeof v.barcode === 'string' && canonicalGtin(v.barcode) ? v.barcode : undefined;
    rows.push({
      externalId: String(v.id), title, url: origin + p.url, category, price: v.price, currency: 'AUD',
      listingType: 'fixed', availability: v.in_stock ? 'active' : 'unavailable', quantity: v.available_quantity,
      identifiers: { sku: code(v.sku), mpn, gtin }, structured: { brand, mpn },
      seller: { name: 'Little Bird Electronics', type: 'retailer' },
    });
  }
  return rows;
}

export async function collectLittleBird(ctx: SearchContext) {
  const term = publicTerm(ctx.query.q);
  if (!term || term.length > 80 || ctx.query.mode !== 'part') return [];
  async function get(url: string): Promise<unknown> {
    const { text } = await providerFetch(url, { providerId: 'littlebird-au', signal: ctx.signal,
      strictOrigin: true, checkRobots: true, retries: 0, rps: 0.75, burst: 1, headers: { Accept: 'application/json' } });
    try { return JSON.parse(text); } catch { invalidLayout('Expected JSON'); }
  }
  const rows = new Map<string, RawListing>();
  const seen = new Set<string>();
  let details = 0;
  let total: number | undefined;
  for (let page = 1; page <= 3; page++) {
    const result = await get(endpoint + '?' + new URLSearchParams({ q: term, per_page: String(sample), page: String(page) }));
    if (!object(result) || !Array.isArray(result.products) || !object(result.meta)) invalidLayout('Unknown product list');
    const { products, meta } = result;
    if (meta.page !== page || meta.per_page !== sample || !integer(meta.total) ||
        total !== undefined && meta.total !== total ||
        (meta.total_pages !== Math.ceil(meta.total / sample) && !(meta.total === 0 && meta.total_pages === 1)) ||
        products.length !== Math.min(sample, meta.total - (page - 1) * sample)) invalidLayout('Inconsistent product page');
    total = meta.total;
    ctx.progress?.({ pages: page, phase: 'fetching' });
    for (const p of products) {
      if (!object(p) || !handle(p.handle) || !integer(p.variant_count) || !p.variant_count || p.variant_count > 100) {
        invalidLayout('Invalid product reference');
      }
      if (seen.has(p.handle)) invalidLayout('Overlapping product pages');
      seen.add(p.handle);
      if (!categoryFor(publicTerm(p.title) ?? '', true)) { rejectRow('query_mismatch'); continue; }
      if (details >= detailLimit || rows.size >= ctx.limit) {
        countQuality('capped', products.length + (page - 1) * sample - seen.size + 1);
        ctx.progress?.({ phase: 'partial' });
        return [...rows.values()];
      }
      details++;
      const group = birdVariants(await get(endpoint + '/' + p.handle), { handle: p.handle, count: p.variant_count }, ctx);
      for (const row of group) {
        if (rows.has(row.externalId)) invalidLayout('Conflicting variant ID');
        rows.set(row.externalId, row);
      }
    }
    if (page === meta.total_pages || !total) break;
    if (page === 3 || details >= detailLimit || rows.size >= ctx.limit) {
      ctx.progress?.({ phase: 'partial' }); break;
    }
  }
  return [...rows.values()];
}
