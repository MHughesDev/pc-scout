import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type { RateLimitConfig, RawListing, SearchContext } from '@pc-scout/core';
import { providerFetch } from '../runtime/http.js';
import { countQuality, invalidLayout, rejectRow } from '../runtime/quality.js';
import { fetchJsonLdListings } from './json-ld.js';

interface SitemapOptions {
  sitemapUrl: string; providerId: string; rateLimit: RateLimitConfig; signal?: AbortSignal;
}

interface Discovery extends SitemapOptions {
  /** Approved product paths and optional index children on the configured origin only. */
  productPath: RegExp;
  sitemapPath?: RegExp;
  currency: string;
  region: string;
}

const parser = new XMLParser({ parseTagValue: false, trimValues: true });
const MAX_CHILDREN = 2;
const MAX_PRODUCTS = 5;

function approvedUrl(value: unknown, origin: string, path: RegExp, child: boolean): string | undefined {
  if (typeof value !== 'string' || value.length >= 2048) return;
  try {
    const u = new URL(value);
    if (u.origin !== origin || u.protocol !== 'https:' || u.username || u.password ||
        u.hash || /%(?:25|2f|5c|3f|23|00)/i.test(u.pathname)) return;
    // Do not follow product queries, tracking parameters, tokens or arbitrary endpoints.
    if (u.search && !(child && /^\?(?:page|from|to)=\d+(?:&(?:page|from|to)=\d+)*$/.test(u.search))) return;
    path.lastIndex = 0;
    if (path.test(u.pathname)) return u.href;
  } catch { /* Ignore malformed loc entries. */ }
}

async function readSitemap(opts: SitemapOptions) {
  const root = new URL(opts.sitemapUrl);
  if (root.protocol !== 'https:' || root.username || root.password) throw new Error('Invalid sitemap source');
  const { text } = await providerFetch(root.href, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, burst: opts.rateLimit.burst, retries: 0,
    checkRobots: true, strictOrigin: true, signal: opts.signal, cacheTtlMs: 3600_000,
  });
  if (text.length > 4_000_000 || /<!DOCTYPE|<!ENTITY/i.test(text) || XMLValidator.validate(text) !== true) {
    invalidLayout('Invalid or unsupported sitemap XML', 'parse_drift');
  }
  let doc;
  try { doc = parser.parse(text); } catch { invalidLayout('Invalid sitemap XML', 'parse_drift'); }
  const index = doc.sitemapindex != null;
  if (index === (doc.urlset != null)) invalidLayout('Expected a sitemap or index');
  const list = index ? doc.sitemapindex.sitemap : doc.urlset.url;
  const entries: Array<{ loc?: unknown } | null> = Array.isArray(list) ? list : list == null ? [] : [list];
  return { index, origin: root.origin, locations: entries.map(e => e?.loc) };
}

/** Inspect one sitemap only. This function never fetches a discovered link. */
export async function fetchSitemapUrls(opts: SitemapOptions & { pathFilter?: RegExp; limit?: number }): Promise<string[]> {
  const map = await readSitemap(opts);
  if (map.index) invalidLayout('Expected a product sitemap');
  const urls = new Set<string>();
  for (const loc of map.locations) {
    const url = approvedUrl(loc, map.origin, /^\//, false);
    if (url && (!opts.pathFilter || opts.pathFilter.test(url))) urls.add(url);
  }
  return [...urls].slice(0, Math.min(500, Math.max(0, opts.limit ?? 200)));
}

/** One signed-off starting route, at most two matching child maps and five product
 * pages. Ranking URL slugs is a discovery hint only; filter the actual product. */
export async function fetchSitemapListings(ctx: SearchContext, opts: Discovery): Promise<RawListing[]> {
  const limit = Math.min(500, Math.max(0, Math.floor(ctx.limit)));
  if (!limit) return [];
  const deadline = ctx.now() + ctx.budgetMs;
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(Math.max(0, Math.ceil(ctx.budgetMs)))]);
  const check = () => {
    signal.throwIfAborted();
    if (ctx.now() >= deadline) throw new DOMException('Deadline', 'AbortError');
  };
  const rows = new Map<string, RawListing>();
  const products = new Set<string>();
  const maps = [new URL(opts.sitemapUrl).href];
  const terms = ctx.query.q?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  let pages = 0;
  let partial = false;
  const report = (phase: string) => ctx.progress?.({ phase, fetched: rows.size, pages });
  try {
    for (const sitemapUrl of maps) {
      check();
      const map = await readSitemap({ ...opts, sitemapUrl, signal });
      pages++;
      report('fetching');
      if (map.index && (!opts.sitemapPath || pages > 1)) invalidLayout('Unapproved or nested sitemap index');
      for (const loc of map.locations) {
        const path = map.index ? opts.sitemapPath! : opts.productPath;
        const url = approvedUrl(loc, map.origin, path, map.index);
        if (!url) continue;
        if (!map.index) products.add(url);
        else if (!maps.includes(url)) {
          if (maps.length <= MAX_CHILDREN) maps.push(url);
          else partial = true;
        }
      }
    }

    const candidates = [...products].map(url => ({
      url, hits: terms.filter(term => new URL(url).pathname.toLowerCase().includes(term)).length,
    })).sort((a, b) => b.hits - a.hits);
    if (candidates.length > MAX_PRODUCTS) partial = true;
    for (const { url } of candidates.slice(0, MAX_PRODUCTS)) {
      if (rows.size >= limit) { partial = true; break; }
      check();
      const listings = await fetchJsonLdListings({ ...opts, url, signal, region: ctx.query.shipsTo ?? opts.region });
      pages++;
      for (const item of listings) {
        const key = [item.title, item.structured?.brand, item.identifiers?.sku, item.identifiers?.mpn,
          item.identifiers?.gtin, ctx.query.titleOnly ? '' : item.description].join(' ').toLowerCase();
        if (!terms.every(term => key.includes(term))) rejectRow('query_mismatch');
        else if (rows.has(item.externalId)) countQuality('duplicates');
        else if (rows.size >= limit) { countQuality('capped'); partial = true; }
        else rows.set(item.externalId, item);
      }
      report('fetching');
    }
  } catch (error) {
    // Do not try another route after a refusal, timeout, or unsupported layout.
    if (!rows.size) throw error;
    partial = true;
  }
  if (partial) report('partial');
  return [...rows.values()];
}
