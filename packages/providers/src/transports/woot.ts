import type { RawListing, SearchContext } from '@pc-scout/core';
import { providerFetchJson } from '../runtime/http.js';
import { collectPages } from '../runtime/pages.js';
import { countQuality, invalidLayout, rejectRow } from '../runtime/quality.js';
import { decimal, stablePageKey } from './offer-fields.js';

interface Range { Minimum?: number; Maximum?: number }
function range(value?: Range | Range[]) {
  return Array.isArray(value) ? value.length === 1 ? value[0] : undefined : value;
}

interface FeedItem {
  OfferId?: string; Url?: string; Title?: string; Subtitle?: string; Condition?: string;
  IsSoldOut?: boolean; IsAvailableOnMobileAppOnly?: boolean; StartDate?: string; EndDate?: string;
  SalePrice?: Range | Range[];
  ListPrice?: Range | Range[];
}

interface Offer {
  Id?: string; IsSoldOut?: boolean;
  Items?: Array<{
    Id?: string; Asin?: string; Win?: string; SalePrice?: number; ListPrice?: number; Title?: string;
    Attributes?: Array<{ Key?: string; Value?: string }>;
  }>;
}

function id(value?: string) {
  if (typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)) return value.toLowerCase();
}

function label(value?: string) {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function usd(value?: number) {
  const price = decimal(value);
  if (price && Number(price.toFixed(2)) === price) return price;
}

function offerLink(href?: string) {
  if (typeof href !== 'string') return;
  try {
    const url = new URL(href);
    if (url.protocol === 'https:' && /^(?:(?:www|computers|electronics)\.)?woot\.com$/.test(url.host)
        && !url.username && !url.password && /^\/offers\/[a-z0-9-]+\/?$/i.test(url.pathname)) {
      return url.origin + url.pathname;
    }
  } catch { return; }
}

function windowOpen(row: FeedItem, now: number) {
  const time = (date: string) => typeof date === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(date) ? Date.parse(date) : NaN;
  return (row.StartDate == null || time(row.StartDate) <= now) && (row.EndDate != null && now < time(row.EndDate));
}

function common(feed: FeedItem, url: string, soldOut?: boolean) {
  const unavailable = feed.IsSoldOut === true || soldOut === true;
  return {
    url, currency: 'USD', description: label(feed.Subtitle), condition: label(feed.Condition),
    listingType: 'fixed' as const, seller: { name: 'Woot!', type: 'retailer' as const },
    postedAt: feed.StartDate, endsAt: feed.EndDate,
    quantity: unavailable ? 0 : undefined, availability: unavailable ? 'unavailable' as const : undefined,
  };
}

// Woot publishes item prices on /getoffers but only offer-level stock and
// shipping method names. A purchase limit is neither quantity nor postage.
function variants(feed: FeedItem, offer: Offer, emit: (row: RawListing) => void) {
  if (!Array.isArray(offer.Items) || !offer.Items.length) return rejectRow('unsupported_layout');
  for (const item of offer.Items) {
    const itemId = id(item?.Id);
    if (!itemId) { rejectRow('missing_id'); continue; }
    const price = usd(item.SalePrice);
    if (!price) { rejectRow('missing_price'); continue; }
    const original = usd(item.ListPrice);
    const attrs = Array.isArray(item.Attributes) ? item.Attributes : [];
    const condition = attrs.find(attr => label(attr?.Key)?.toLowerCase() === 'condition');
    const options = attrs.filter(attr => attr !== condition).map(attr => label(attr?.Value)).filter(Boolean);
    const asin = label(item.Asin);
    emit({
      ...common(feed, offerLink(feed.Url)!, offer.IsSoldOut),
      externalId: id(feed.OfferId) + ':' + itemId,
      title: [label(item.Title) ?? label(feed.Title), ...options].join(' · '),
      condition: label(condition?.Value) ?? label(feed.Condition),
      price, originalPrice: original && original > price ? original : undefined,
      identifiers: { asin: asin && /^[A-Z0-9]{10}$/.test(asin) ? asin : undefined, sku: label(item.Win) },
    });
  }
}

/** Official US Computers feed. Never use the low end of a range as the price. */
export async function collectWoot(ctx: SearchContext): Promise<RawListing[]> {
  const key = process.env.WOOT_API_KEY?.trim();
  if (!key) throw new Error('Missing Woot credentials');
  const headers = { 'x-api-key': key, Accept: 'application/json' };
  const options = { providerId: 'woot', rps: 1, burst: 1, strictOrigin: true, retries: 0, signal: ctx.signal, headers };
  const terms = ctx.query.q?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  const end = ctx.now() + ctx.budgetMs;
  const seen = new Set<string>();
  return collectPages(ctx, async page => {
    const reply = await providerFetchJson<{ Items: FeedItem[]; TotalPages?: number } | FeedItem[]>(
      'https://developer.woot.com/feed/Computers?page=' + page, options,
    );
    const feed = Array.isArray(reply) ? { Items: reply, TotalPages: undefined } : reply;
    if (!Array.isArray(feed?.Items) || (feed.TotalPages !== undefined &&
        (!Number.isSafeInteger(feed.TotalPages) || feed.TotalPages < 0))) {
      invalidLayout('Invalid Woot Computers page');
    }
    const items: RawListing[] = [];
    const emit = (row: RawListing) => {
      const text = [row.title, row.description, row.identifiers?.asin, row.identifiers?.sku].join(' ').toLowerCase();
      if (terms.every(term => text.includes(term))) items.push(row);
      else rejectRow('query_mismatch');
    };
    const ranges = new Map<string, FeedItem>();
    for (const entry of feed.Items) {
      const externalId = id(entry?.OfferId);
      if (!externalId) { rejectRow('missing_id'); continue; }
      if (seen.has(externalId)) { countQuality('duplicates'); continue; }
      seen.add(externalId);
      if (entry.IsAvailableOnMobileAppOnly !== false || !windowOpen(entry, ctx.now())) { rejectRow('not_offer'); continue; }
      const url = offerLink(entry.Url);
      if (!url) { rejectRow('invalid_link'); continue; }
      const title = label(entry.Title);
      if (!title) { rejectRow('parse_drift'); continue; }
      const min = usd(range(entry.SalePrice)?.Minimum);
      const max = usd(range(entry.SalePrice)?.Maximum);
      if (!min || !max || max < min) { rejectRow('missing_price'); continue; }
      if (min !== max) {
        // Resolve mixed-price offers only when part of the query appears in the feed.
        const summary = [title, label(entry.Subtitle)].join(' ').toLowerCase();
        if (terms.length && !terms.some(term => summary.includes(term))) { rejectRow('query_mismatch'); continue; }
        if (ranges.size < 25) ranges.set(externalId, entry);
        else { countQuality('capped'); ctx.progress?.({ phase: 'partial' }); }
        continue;
      }
      const list = usd(range(entry.ListPrice)?.Minimum);
      emit({
        ...common(entry, url), externalId, title, price: min,
        originalPrice: list && list > min && list === usd(range(entry.ListPrice)?.Maximum) ? list : undefined,
        availability: entry.IsSoldOut === false ? 'active' : entry.IsSoldOut === true ? 'unavailable' : undefined,
      });
    }
    if (ranges.size) {
      try {
        ctx.signal.throwIfAborted();
        if (ctx.now() >= end) throw new DOMException('Deadline', 'AbortError');
        const details = await providerFetchJson<Offer[]>('https://developer.woot.com/getoffers', {
          ...options, method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify([...ranges.keys()]),
        });
        if (!Array.isArray(details)) invalidLayout('Invalid Woot detail batch');
        for (const detail of details) {
          const key = id(detail?.Id);
          const entry = key && ranges.get(key);
          if (!entry) { rejectRow('missing_id'); continue; }
          ranges.delete(key);
          if (!windowOpen(entry, ctx.now())) { rejectRow('not_offer'); continue; }
          variants(entry, detail, emit);
        }
        if (ranges.size) rejectRow('unsupported_layout', ranges.size);
      } catch (error) {
        rejectRow('unsupported_layout', ranges.size);
        if (!items.length) throw error;
        ctx.progress?.({ phase: 'partial' });
        return { items, hasMore: false };
      }
    }
    return { items, hasMore: feed.TotalPages === undefined ? feed.Items.length >= 100 : page < feed.TotalPages, cursorKey: stablePageKey(feed.Items.map(row => row?.OfferId)) };
  });
}
