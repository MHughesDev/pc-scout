import { knownCurrency, type RawListing, type SearchContext } from '@pc-scout/core';
import { providerFetchJson } from '../runtime/http.js';
import { collectPages } from '../runtime/pages.js';
import { invalidLayout, rejectRow } from '../runtime/quality.js';
import { decimal, offerId, publicProductLink, retailInstant, stablePageKey } from '../transports/offer-fields.js';

export function mlaAuthorized() {
  return process.env.PC_SCOUT_MLA_APPROVAL === 'search-and-history' &&
    /^[A-Za-z0-9._~-]{8,2048}$/.test(process.env.MELI_ACCESS_TOKEN ?? '') &&
    /^[1-5]$/.test(process.env.PC_SCOUT_MLA_PAGES ?? '1');
}

function priceField(value: unknown) {
  // A bare grouping separator is ambiguous. Accept a local grouping only
  // when a comma fixes the decimal position. Never fall back to installments.
  if (typeof value === 'string') {
    if (/^(?:\d{1,3}(?:\.\d{3})+|\d+),\d{1,2}$/.test(value))
      value = value.replaceAll('.', '').replace(',', '.');
    else if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return;
  }
  const n = decimal(value);
  if (n && n === Number(n.toFixed(2))) return n;
}

function product(value: unknown, id: string) {
  if (typeof value !== 'string' || !/^https:\/\/(?:www|articulo)\.mercadolibre\.com\.ar\/[^\s\\]+$/i.test(value)) return;
  try {
    const url = new URL(value);
    const code = /(?:^|\/)MLA-?(\d+)(?:-|\/|$)/i.exec(url.pathname)?.[1];
    if (!code || (/^MLA\d+$/.test(id) && id !== 'MLA' + code)) return;
    return publicProductLink(url);
  } catch { return; }
}

const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' });
export function mlaLocalDay(timestamp: string) {
  if (!/(?:Z|[+-]\d\d:\d\d)$/.test(timestamp) ||
      !Number.isFinite(retailInstant(timestamp.replace(/\.\d{1,7}(?=Z|[+-])/, ''))) ||
      !Number.isFinite(Date.parse(timestamp))) return;
  return day.format(Date.parse(timestamp));
}

type Item = Record<string, unknown>;

function readItem(it: Item, now: number): RawListing | undefined {
  const id = offerId(it?.id);
  if (!id || !/^[\w-]{1,64}$/.test(id) || (/^M[A-Z]{2}\d+$/i.test(id) && !/^MLA\d+$/.test(id)) ||
      (it.site_id != null && it.site_id !== 'MLA')) return rejectRow('missing_id');
  if (it.buying_mode != null && it.buying_mode !== 'buy_it_now') return rejectRow('not_offer');
  const price = priceField(it.price);
  if (!price) return rejectRow('missing_price');
  if (typeof it.title !== 'string' || !it.title.trim()) return rejectRow('parse_drift');
  const url = product(it.permalink, id);
  if (!url) return rejectRow('invalid_link');
  // Known foreign locale prices are excluded here. The shared normalizer
  // counts unknown ISO codes at the normalization boundary.
  const currency = it.currency_id;
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) ||
      (knownCurrency(currency) && currency !== 'ARS' && currency !== 'USD')) return rejectRow('invalid_currency');
  const start = it.start_time;
  if (start != null && (typeof start !== 'string' || !mlaLocalDay(start) || Date.parse(start) > now))
    return rejectRow('parse_drift');
  return {
    externalId: id, url, title: it.title, price, currency, postedAt: typeof start === 'string' ? start : undefined,
    images: typeof it.thumbnail === 'string' ? [it.thumbnail] : [],
    quantity: it.available_quantity === 0 ? 0 : undefined,
    condition: typeof it.condition === 'string' ? it.condition : undefined,
    seller: { type: 'unknown' },
  };
}

interface Reply {
  results?: Item[];
  paging?: { offset: number; total: number; limit: number };
  site_id?: string;
}

export async function collectMla(ctx: SearchContext) {
  const token = process.env.MELI_ACCESS_TOKEN;
  const cap = Number(process.env.PC_SCOUT_MLA_PAGES ?? 1);
  let offset = 0;
  let total: number | undefined;
  return collectPages(ctx, async (page, limit) => {
    if (!mlaAuthorized() || process.env.MELI_ACCESS_TOKEN !== token ||
        Number(process.env.PC_SCOUT_MLA_PAGES ?? 1) !== cap || page > cap) throw Error('MLA scope changed');
    const size = Math.min(limit, 50);
    const params = new URLSearchParams({ q: ctx.query.q?.trim() || 'computadora', offset: String(offset), limit: String(size) });
    const data = await providerFetchJson<Reply>('https://api.mercadolibre.com/sites/MLA/search?' + params, {
      providerId: 'mercadolibre-ar', rps: 1, burst: 1, signal: ctx.signal, strictOrigin: true,
      headers: { Authorization: 'Bearer ' + token },
    });
    if (!Array.isArray(data?.results) || data.results.length > size || (data.site_id != null && data.site_id !== 'MLA'))
      invalidLayout('Invalid Mercado Libre response');
    const p = data.paging;
    let more = false;
    if (p !== undefined) {
      if (!p || p.offset !== offset || !Number.isSafeInteger(p.limit) || p.limit < 1 || p.limit > size ||
          !Number.isSafeInteger(p.total) || p.total < offset + data.results.length || data.results.length > p.limit ||
          (total !== undefined && p.total !== total)) invalidLayout('Unconfirmed MLA page');
      total = p.total;
      offset += data.results.length;
      more = offset < total && data.results.length === p.limit;
      if (offset < total && (!more || page >= cap)) ctx.progress?.({ phase: 'partial' });
    } else if (page > 1 || data.results.length >= size) ctx.progress?.({ phase: 'partial' });
    const items = data.results.map(it => readItem(it, ctx.now())).filter((r): r is RawListing => !!r);
    return { items, hasMore: more && page < cap, cursorKey: stablePageKey(data.results.map(it => it?.id)) };
  });
}
