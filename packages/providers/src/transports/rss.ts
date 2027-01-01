import { invalidLayout, rejectRow } from '../runtime/quality.js';
import { XMLParser } from 'fast-xml-parser';
import type { RawListing, RateLimitConfig } from '@pc-scout/core';
import { askingPrice } from './asking-price.js';
import { providerFetch } from '../runtime/http.js';

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

/** RSS/Atom feed transport (T5). Craigslist, deal blogs, forum FS sections. */
export async function fetchRssItems(opts: {
  region?: string; query?: string; classified?: boolean;
  url: string; providerId: string; rateLimit: RateLimitConfig; signal?: AbortSignal;
}): Promise<RawListing[]> {
  const { text } = await providerFetch(opts.url, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, burst: opts.rateLimit.burst,
    checkRobots: true, signal: opts.signal, cacheTtlMs: 10 * 60_000,
  });
  let doc;
  try {
    doc = parser.parse(text, true);
  } catch {
    invalidLayout('Invalid feed XML', 'parse_drift');
  }
  if (doc?.rss?.channel == null && doc?.feed == null) invalidLayout('Unsupported feed layout');
  const channelItems = doc?.rss?.channel?.item;
  const atomEntries = doc?.feed?.entry;
  const entries = channelItems ?? atomEntries;
  const rawItems: unknown[] = Array.isArray(entries) ? entries : entries == null ? [] : [entries];

  return rawItems.flatMap((raw) => {
    const row = rssItemToListing(raw as Record<string, unknown>, opts.region, opts.classified);
    if (!row) return [];
    if (!matchesQuery(row, opts.query)) { rejectRow('query_mismatch'); return []; }
    return [row];
  });
}

function matchesQuery(row: RawListing, query?: string): boolean {
  const haystack = [row.title, row.description].join(' ').toLowerCase();
  return !query || query.toLowerCase().split(/\s+/).every((term) => haystack.includes(term));
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim() || undefined;
  if (value && typeof value === 'object' && '#text' in value) return text(value['#text']);
}

function outbound(value: unknown): string | undefined {
  for (const link of Array.isArray(value) ? value : [value]) {
    if (link?.['@_rel'] && link['@_rel'] !== 'alternate') continue;
    const href = text(link?.['@_href']) ?? text(link);
    if (!href) continue;
    try {
      const url = new URL(href);
      if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
    } catch { /* Discard malformed feed links. */ }
  }
}

/** Accept explicit asks only. Do not treat percentages or coupon values as prices. */
export function rssItemToListing(item: Record<string, unknown>, region = '*', classified = false): RawListing | null {
  const title = text(item?.title);
  const link = outbound(item?.link);
  if (!title || !link) {
    rejectRow(!title ? 'parse_drift' : 'invalid_link');
    return null;
  }
  const description = text(item.description) ?? text(item['content:encoded']) ?? text(item.summary);
  const guid = text(item.guid) ?? text(item.id) ?? link;
  const pubDate = text(item.pubDate) ?? text(item.published) ?? text(item.updated);
  const price = askingPrice(title, region);
  if (!price) { rejectRow('missing_price'); return null; }
  return {
    externalId: hashId(guid), url: link, title,
    description: description?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    price, currency: price.currency, postedAt: pubDate,
    listingType: classified ? 'classified' : 'fixed',
    seller: { type: classified ? 'private' : 'unknown' },
  };
}

function hashId(input: string): string {
  let h = 0;
  for (let i = 0; i < input.length; i++) h = (Math.imul(31, h) + input.charCodeAt(i)) | 0;
  return `rss-${(h >>> 0).toString(36)}`;
}
