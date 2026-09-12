import { XMLParser } from 'fast-xml-parser';
import type { RawListing, RateLimitConfig } from '@pc-scout/core';
import { providerFetch } from '../runtime/http.js';

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

/** RSS/Atom feed transport (T5). Craigslist, deal blogs, forum FS sections. */
export async function fetchRssItems(opts: {
  url: string; providerId: string; rateLimit: RateLimitConfig; signal?: AbortSignal;
}): Promise<RawListing[]> {
  const { text } = await providerFetch(opts.url, {
    providerId: opts.providerId, rps: opts.rateLimit.rps, burst: opts.rateLimit.burst,
    checkRobots: true, signal: opts.signal, cacheTtlMs: 10 * 60_000,
  });
  const doc = parser.parse(text);
  const channelItems = doc?.rss?.channel?.item;
  const atomEntries = doc?.feed?.entry;
  const rawItems: unknown[] = Array.isArray(channelItems) ? channelItems : channelItems ? [channelItems]
    : Array.isArray(atomEntries) ? atomEntries : atomEntries ? [atomEntries] : [];

  return rawItems.map((raw) => rssItemToListing(raw as Record<string, unknown>)).filter((x): x is RawListing => x !== null);
}

function text(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && '#text' in (v as object)) return String((v as Record<string, unknown>)['#text']);
  return String(v);
}

function rssItemToListing(item: Record<string, unknown>): RawListing | null {
  const title = text(item.title);
  const link = text(item.link) ?? (typeof item.link === 'object' ? (item.link as Record<string, unknown>)['@_href'] as string : undefined);
  if (!title || !link) return null;
  const description = text(item.description) ?? text(item['content:encoded']) ?? text(item.summary);
  const guid = text(item.guid) ?? text(item.id) ?? link;
  const pubDate = text(item.pubDate) ?? text(item.published) ?? text(item.updated);

  // Craigslist-style feeds embed a price in the title ("$450 - Gaming PC ...").
  const priceMatch = title.match(/\$[\d,.]+/);

  return {
    externalId: hashId(guid),
    url: link,
    title: title.replace(/^\$[\d,.]+\s*[-–—]?\s*/, ''),
    description: description?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    price: priceMatch?.[0],
    postedAt: pubDate,
    seller: { type: 'private' },
  };
}

function hashId(input: string): string {
  let h = 0;
  for (let i = 0; i < input.length; i++) h = (Math.imul(31, h) + input.charCodeAt(i)) | 0;
  return `rss-${(h >>> 0).toString(36)}`;
}
