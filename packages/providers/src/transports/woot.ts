import type { RawListing, SearchContext } from '@pc-scout/core';
import { providerFetchJson } from '../runtime/http.js';
import { collectPages } from '../runtime/pages.js';
import { invalidLayout, rejectRow } from '../runtime/quality.js';
import { decimal, offerId, stablePageKey } from './offer-fields.js';

type Item = Record<string, unknown>;

// The portal's examples show a PriceRange object and the schema also
// describes a singleton array. Neither a floor nor a ceiling is an offer.
function exact(value: unknown) {
  const range = Array.isArray(value) ? value.length === 1 ? value[0] : null : value;
  if (!range || typeof range !== 'object') return;
  const amount = decimal(range.Minimum);
  if (amount && amount === decimal(range.Maximum)) return amount;
}

function instant(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN;
  return Date.parse(value);
}

function offerUrl(value: unknown) {
  try {
    if (typeof value !== 'string') return;
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.port && !url.username && !url.password &&
        /^(?:www|computers|electronics|tools)\.woot\.com$/.test(url.hostname) && /^\/offers\/[\w-]+\/?$/.test(url.pathname)) {
      return url.origin + url.pathname;
    }
  } catch { return; }
}

export function collectWoot(ctx: SearchContext): Promise<RawListing[]> {
  const key = process.env.WOOT_API_KEY?.trim();
  if (!key) throw new Error('Missing Woot key');
  const terms = ctx.query.q?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  return collectPages(ctx, async page => {
    const data = await providerFetchJson<{ Items: Item[] } | Item[]>('https://developer.woot.com/feed/Computers?page=' + page, {
      providerId: 'woot', headers: { 'x-api-key': key }, rps: 1, burst: 1, strictOrigin: true, signal: ctx.signal,
    });
    const rows = Array.isArray(data) ? data : data?.Items;
    if (!Array.isArray(rows)) invalidLayout('Invalid Woot response');
    const items: RawListing[] = [];
    for (const row of rows) {
      const externalId = offerId(row?.OfferId);
      if (!externalId) { rejectRow('missing_id'); continue; }
      const url = offerUrl(row.Url);
      if (!url) { rejectRow('invalid_link'); continue; }
      const start = instant(row.StartDate);
      const end = instant(row.EndDate);
      if (row.IsAvailableOnMobileAppOnly !== false || !(end > ctx.now()) ||
          (row.StartDate != null && !(start <= ctx.now()))) { rejectRow('not_offer'); continue; }
      if (typeof row.Title !== 'string' || !row.Title.trim()) { rejectRow('parse_drift'); continue; }
      const title = row.Title.trim();
      if (!terms.every(term => title.toLowerCase().includes(term))) { rejectRow('query_mismatch'); continue; }
      const price = exact(row.SalePrice);
      const list = exact(row.ListPrice);
      if (!price) { rejectRow('missing_price'); continue; }
      items.push({
        externalId, title, url, price, currency: 'USD', originalPrice: list && list > price ? list : undefined,
        condition: typeof row.Condition === 'string' ? row.Condition : undefined,
        seller: { name: 'Woot', type: 'retailer' }, endsAt: end, postedAt: Number.isFinite(start) ? start : undefined,
        quantity: row.IsSoldOut === true ? 0 : undefined,
        availability: row.IsSoldOut === false ? 'active' : undefined,
      });
    }
    return { items, hasMore: rows.length >= 100, cursorKey: stablePageKey(rows.map(r => r?.OfferId)) };
  });
}
