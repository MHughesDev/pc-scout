import { XMLParser } from 'fast-xml-parser';
import { detectPartCategory, detectSystemType, publicTerm, validEndDay, type RawListing, type SearchContext } from '@pc-scout/core';
import { providerFetch } from '../runtime/http.js';
import { countQuality, invalidLayout, rejectRow } from '../runtime/quality.js';
import { askingPrice } from '../transports/asking-price.js';
import { defineProvider } from './define.js';

const origin = 'https://www.ozbargain.com.au';
const parser = new XMLParser({ ignoreAttributes: false, parseTagValue: false });
const ttl = 72 * 3600_000;
const rate = { rps: 1, burst: 1 };

function object(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

// A deal post is evidence of an advertised ask. Do not infer a shop's stock,
// shipping or seller identity, and do not follow the redirect or copy the post.
function deal(row: unknown, { now, query }: SearchContext): RawListing | undefined {
  if (!object(row) || !object(row['ozb:meta'])) return rejectRow('unsupported_layout');
  const meta = row['ozb:meta'];
  const id = typeof row.link === 'string' && /^https:\/\/www\.ozbargain\.com\.au\/node\/([1-9]\d{0,11})$/.exec(row.link)?.[1];
  if (!id) return rejectRow('invalid_link');
  const title = typeof row.title === 'string' && publicTerm(row.title.replace(/\s+@\s+/g, ' · '));
  if (!title || typeof row.pubDate !== 'string' || !/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{1,2} [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d (?:[+-]\d{4}|GMT)$/.test(row.pubDate)) {
    return rejectRow('parse_drift');
  }
  const posted = Date.parse(row.pubDate);
  if (!Number.isFinite(posted)) return rejectRow('parse_drift');
  const expiry = meta['@_expiry'];
  if (expiry !== undefined && (typeof expiry !== 'string' || !validEndDay(expiry.slice(0, 10)) ||
    !/^.{10}T\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d)$/.test(expiry) || !Number.isFinite(Date.parse(expiry)))) {
    return rejectRow('parse_drift');
  }
  const time = now();
  if (posted > time || time - posted >= ttl || row['ozb:title-msg'] != null ||
      typeof expiry === 'string' && Date.parse(expiry) <= time ||
      /\b(?:pre[- ]?order|cashback|rebate|subscriber|membership|prime|members?|per month|gift card|coupon|voucher|price beat|minimum spend|after code|using code|with code|from\s+\$)/i.test(title)) {
    return rejectRow('not_offer');
  }
  const system = detectSystemType(title) ?? (/\bdesktop\b(?! memory| ram)/i.test(title) ? 'desktop_tower' : undefined);
  const part = system ? undefined : detectPartCategory(title);
  if (query.mode === 'pc' ? !system || /\b(?:charger|stand|sleeve|bag|dock|replacement|adapter|memory kit|battery|screen protector)\b/i.test(title)
      : !part || part === 'os_software' || query.category && query.category !== part) return rejectRow('query_mismatch');
  if (query.q && !query.q.toLowerCase().split(/\s+/).every(word => title.toLowerCase().includes(word))) return rejectRow('query_mismatch');
  // Bare dollars on this Australian feed are AUD. Reject conversions, ranges,
  // foreign prices, monthly charges, second amounts and negotiated prices.
  if ((title.match(/\$/g) ?? []).length !== 1 || /(?:\b(?:US|NZ|HK|CA|SG|C|S)\$|\b(?:USD|NZD|CAD|GBP|EUR)\b|[£€¥]|\$[\d,.]+\s*\/)/i.test(title)) {
    return rejectRow('missing_price');
  }
  const price = askingPrice(title.replace(/(?:\bAU?\$|\$)/, 'AU$'), 'AU');
  if (!price || price.currency !== 'AUD') return rejectRow('missing_price');
  return {
    externalId: id, url: origin + '/node/' + id, title, price, currency: 'AUD', listingType: 'fixed',
    postedAt: new Date(posted), endsAt: typeof expiry === 'string' ? expiry : undefined,
    category: part, systemType: system,
  };
}

export function computingDeals(xml: string, ctx: SearchContext) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) invalidLayout('Unsupported feed declaration');
  let feed;
  try { feed = parser.parse(xml, true); }
  catch { invalidLayout('Invalid computing feed', 'parse_drift'); }
  const channel = feed?.rss?.channel;
  if (!object(channel) || feed.rss['@_xmlns:ozb'] !== origin) invalidLayout('Unknown computing feed');
  const rows = channel.item == null ? [] : Array.isArray(channel.item) ? channel.item : [channel.item];
  if (rows.length > 100) invalidLayout('Oversized computing feed');
  const offers = new Map<string, RawListing>();
  for (const row of rows) {
    const result = deal(row, ctx);
    if (!result) continue;
    if (offers.has(result.externalId)) countQuality('duplicates');
    else offers.set(result.externalId, result);
  }
  return [...offers.values()];
}

export const ozBargain = defineProvider({
  definition: {
    id: 'ozbargain', name: 'OzBargain Computing (AU)', tier: 'T5', cost: 'free_open', category: 'deals',
    listingTypes: ['fixed'], unsupportedFilters: ['radiusKm', 'hasImages'], currency: 'AUD',
    regions: ['AU'], kinds: ['pc', 'part'], nativeFacets: [], rateLimit: rate,
    notes: 'Australian computing feed. Recent advertised prices only. Check stock, restrictions and delivery.',
  },
  fixtureCount: 15,
  async fetch(ctx) {
    const { text } = await providerFetch(origin + '/cat/computing/feed', {
      providerId: 'ozbargain', ...rate, signal: ctx.signal, checkRobots: true, strictOrigin: true, retries: 0,
    });
    return computingDeals(text, ctx);
  },
});
