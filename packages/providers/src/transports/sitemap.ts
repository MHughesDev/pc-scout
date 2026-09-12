import { XMLParser } from 'fast-xml-parser';
import type { RateLimitConfig } from '@pc-scout/core';
import { providerFetch } from '../runtime/http.js';

const parser = new XMLParser({ ignoreAttributes: false });

/** Discovers PDP URLs from a sitemap so T6 (JSON-LD) has something to fetch. */
export async function fetchSitemapUrls(opts: {
  sitemapUrl: string; providerId: string; rateLimit: RateLimitConfig; pathFilter?: RegExp; limit?: number; signal?: AbortSignal;
}): Promise<string[]> {
  const { text } = await providerFetch(opts.sitemapUrl, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, checkRobots: true, signal: opts.signal, cacheTtlMs: 3600_000,
  });
  const doc = parser.parse(text);
  const urlset = doc?.urlset?.url;
  const entries: Array<{ loc: string }> = Array.isArray(urlset) ? urlset : urlset ? [urlset] : [];
  let urls = entries.map((e) => e.loc).filter(Boolean);
  if (opts.pathFilter) urls = urls.filter((u) => opts.pathFilter!.test(u));
  return urls.slice(0, opts.limit ?? 200);
}
