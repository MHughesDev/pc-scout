import { canonicalGtin, knownCurrency, parsePrice, type RawListing } from '@pc-scout/core';
import { XMLParser } from 'fast-xml-parser';
import { countQuality, invalidLayout, rejectRow } from '../runtime/quality.js';
import { decimal, offerId } from './offer-fields.js';

export interface MerchantFeedOptions {
  /** Exact approved product hosts, never wildcard suffixes or redirect URLs. */
  allowedHosts: readonly string[];
  region: string;
  currency: string;
  query?: string;
  now?: number;
  seller?: string;
  marketplace?: boolean;
  requireSingleUnit?: boolean;
}

type Fields = Record<string, unknown>;

function object(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function many(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

function field(row: Fields, name: string): string | undefined {
  const value = row['g:' + name] ?? row[name];
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function xmlItems(source: string): unknown[] {
  // Never resolve user-supplied entities. Keep numeric identifiers as strings.
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) invalidLayout('Unsupported merchant XML declarations');
  let doc;
  try {
    doc = new XMLParser({ parseTagValue: false, ignoreAttributes: false }).parse(source, true);
  } catch {
    invalidLayout('Malformed merchant XML', 'parse_drift');
  }
  const rss = doc?.rss;
  if (rss?.['@_xmlns:g'] !== 'http://base.google.com/ns/1.0' || rss['@_version'] !== '2.0' ||
      (!object(rss.channel) && rss.channel !== '')) invalidLayout('Expected Merchant RSS 2.0');
  return many(rss.channel.item);
}

// A quoted description may contain newlines or delimiters. Fail closed if a
// damaged quote makes it impossible to identify the next product boundary.
function* records(source: string): Generator<string[]> {
  const sep = source.split(/\r?\n/, 1)[0]!.includes('\t') ? '\t' : ',';
  let record: string[] = [];
  let i = 0;
  while (i <= source.length) {
    let value = '';
    if (source[i] === '"') {
      i++;
      while (true) {
        const end = source.indexOf('"', i);
        if (end < 0) invalidLayout('Unclosed merchant field', 'parse_drift');
        value += source.slice(i, end);
        i = end + 1;
        if (source[i] !== '"') break;
        value += '"';
        i++;
      }
    } else {
      const start = i;
      while (i < source.length && source[i] !== sep && source[i] !== '\n' && source[i] !== '\r') i++;
      value = source.slice(start, i);
    }
    if (record.length >= 512) invalidLayout('Too many merchant columns');
    record.push(value.trim());
    const next = source[i++];
    if (next === sep) continue;
    if (next === '\r' && source[i] === '\n') i++;
    if (next && next !== '\r' && next !== '\n') invalidLayout('Malformed merchant field', 'parse_drift');
    if (record.length > 1 || record[0]) yield record;
    record = [];
  }
}

function* tableItems(source: string): Generator<Fields> {
  const rows = records(source);
  const first = rows.next();
  if (first.done) invalidLayout('Empty merchant file');
  const columns = first.value.map(key => key.toLowerCase().replace(/^g:/, '').replace(/ +/g, '_'));
  const simple = columns.filter(key => !/^shipping(?:\(.*\))?$/.test(key));
  if (!['id', 'title', 'link', 'price'].every(key => columns.includes(key)) || new Set(simple).size !== simple.length) {
    invalidLayout('Invalid merchant columns');
  }
  for (const values of rows) {
    if (values.length !== columns.length) { rejectRow('parse_drift'); continue; }
    const row: Fields = Object.create(null);
    const shipping: Fields[] = [];
    for (const [i, key] of columns.entries()) {
      const value = values[i]!;
      const group = /^shipping(?:\(([^)]+)\))?$/.exec(key);
      if (!group) { row[key] = value; continue; }
      if (!value) continue;
      const keys = (group[1] ?? 'country:region:service:price').split(':');
      const parts = value.split(':');
      if (parts.length === keys.length && new Set(keys).size === keys.length) {
        shipping.push(Object.fromEntries(keys.map((key, j) => [key, parts[j]])));
      }
    }
    yield { ...row, shipping };
  }
}

function approvedUrl(value: string | undefined, hosts: readonly string[]): string | undefined {
  if (!value || /[\x00-\x20\\]/.test(value)) return;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !hosts.includes(url.hostname)) return;
    if ([...url.searchParams.keys()].some(key => /token|signature|password|api[-_]?key|credential|sessionid/i.test(key))) return;
    return url.href;
  } catch { return; }
}

/** Feed prices require an explicit ISO code. Never round extra precision into a different quote. */
function amount(value: string | undefined, currency: string): number | undefined {
  const match = /^(\d+(?:\.\d{1,4})?)\s+([A-Z]{3})$/.exec(value ?? '');
  if (match?.[2] !== currency) return;
  const n = decimal(match[1]);
  if (n !== undefined && parsePrice(n, currency)?.amount === n) return n;
}

function shippingCost(row: Fields, options: MerchantFeedOptions): number | undefined {
  if (row['g:minimum_order_value'] || row.minimum_order_value) return;
  const rates: number[] = [];
  for (const quote of many(row['g:shipping'] ?? row.shipping)) {
    if (!object(quote) || field(quote, 'country') !== options.region) continue;
    // Exclude loyalty pricing. A narrower geographic rate can override a
    // country-wide quote, so with no postal destination the cost is unknown.
    if (field(quote, 'loyalty_program_label') || field(quote, 'loyalty_tier_label')) continue;
    if (['region', 'postal_code', 'location_id', 'location_group_name'].some(k => field(quote, k))) return;
    const rate = amount(field(quote, 'price'), options.currency);
    if (rate !== undefined) rates.push(rate);
  }
  if (rates.length) return Math.min(...rates);
}

// Merchant date-only ranges include the complete final day. A missing time zone means UTC.
function instant(value: string, end = false): number {
  const match = /^(\d{4}-\d\d-\d\d)(?:T([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(Z|[+-]\d\d:?\d\d)?)?$/.exec(value);
  if (!match) return NaN;
  const day = Date.parse(match[1]!);
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== match[1]) return NaN;
  if (!match[2]) return day + (end ? 86_400_000 : 0);
  return Date.parse(value + (match[4] ? '' : 'Z'));
}

function onSale(range: string | undefined, now: number): boolean {
  if (!range) return true;
  const parts = range.split('/');
  return parts.length === 2 && instant(parts[0]!) <= now && now < instant(parts[1]!, true);
}

function product(row: unknown, options: MerchantFeedOptions, now: number): RawListing | undefined {
  if (!object(row)) return rejectRow('parse_drift');
  const suppliedId = offerId(field(row, 'id'));
  const sellerId = offerId(field(row, 'seller_id'));
  if (options.marketplace && !sellerId) return rejectRow('missing_id');
  const minimum = field(row, 'minimum_order_quantity') ?? field(row, 'minimum_quantity') ?? field(row, 'moq');
  if ((options.requireSingleUnit || minimum != null) && minimum !== '1') return rejectRow('not_offer');
  if (field(row, 'minimum_order_value') || field(row, 'subscription_cost') || field(row, 'installment')) {
    return rejectRow('not_offer');
  }
  const externalId = suppliedId && sellerId && options.marketplace
    ? encodeURIComponent(sellerId) + ':' + encodeURIComponent(suppliedId) : suppliedId;
  if (!externalId) return rejectRow('missing_id');
  const name = field(row, 'title');
  if (!name) return rejectRow('parse_drift');
  const url = approvedUrl(field(row, 'link'), options.allowedHosts);
  if (!url) return rejectRow('invalid_link');
  const expires = field(row, 'expiration_date');
  if (expires && !(instant(expires, true) > now)) return rejectRow('not_offer');
  const currency = options.currency;
  const price = field(row, 'price');
  if (price && !price.endsWith(' ' + currency)) return rejectRow('invalid_currency');
  const regular = amount(price, currency);
  if (!regular) return rejectRow('missing_price');
  const sale = amount(field(row, 'sale_price'), currency);
  const range = field(row, 'sale_price_effective_date');
  const hasRange = row['g:sale_price_effective_date'] ?? row.sale_price_effective_date;
  const discounted = sale && sale < regular && (!hasRange || range) && onSale(range, now);
  const status = field(row, 'availability')?.toLowerCase().replace(/ +/g, '_');
  const unavailable = status === 'out_of_stock';
  const brand = field(row, 'brand');
  const mpn = field(row, 'mpn');
  const gtin = field(row, 'gtin');
  const size = field(row, 'size');
  const color = field(row, 'color');
  const pack = field(row, 'multipack');
  const variants = [size, color, status === 'preorder' || status === 'backorder' ? status : undefined,
    pack && /^[1-9]\d*$/.test(pack) && Number(pack) > 1 ? pack + '-pack' : undefined];
  const title = [name, ...variants.filter(v => v && !name.toLowerCase().includes(v.toLowerCase()))].join(' · ');
  const cost = shippingCost(row, options);
  return {
    externalId, url, title, listingType: 'fixed',
    description: field(row, 'description')?.replace(/<[^>]+>/g, ' ').slice(0, 2000),
    images: [approvedUrl(field(row, 'image_link'), options.allowedHosts)].filter(Boolean),
    price: discounted ? sale : regular, originalPrice: discounted ? regular : undefined, currency,
    shippingCost: cost, shipsTo: cost === undefined ? undefined : [options.region],
    condition: field(row, 'condition'), quantity: unavailable ? 0 : undefined,
    availability: status === 'in_stock' ? 'active' : unavailable ? 'unavailable' : undefined,
    seller: options.marketplace ? { type: 'marketplace', name: field(row, 'seller_name') ?? sellerId }
      : { type: options.seller ? 'retailer' : 'unknown', name: options.seller },
    identifiers: { sku: field(row, 'sku'), mpn, gtin: gtin && canonicalGtin(gtin) ? gtin : undefined },
    structured: { brand, mpn, color, size, itemGroupId: field(row, 'item_group_id'), multipack: pack, availability: status },
  };
}

/** One authorized merchant snapshot. No URL discovery, network access or access grants here. */
export function parseMerchantFeed(text: string, options: MerchantFeedOptions): RawListing[] {
  if (!options.allowedHosts.length || !/^[A-Z]{2}$/.test(options.region) || !knownCurrency(options.currency)) {
    invalidLayout('Invalid merchant scope');
  }
  if (Buffer.byteLength(text) > 8 * 1024 * 1024) invalidLayout('Merchant feed exceeds 8 MiB');
  const source = text.replace(/^\uFEFF/, '');
  const entries = source.trimStart().startsWith('<') ? xmlItems(source) : tableItems(source);
  const now = options.now ?? Date.now();
  const terms = options.query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  const offers = new Map<string, RawListing>();
  for (const entry of entries) {
    const row = product(entry, options, now);
    if (!row) continue;
    const search = [row.externalId, row.title, row.url, row.structured?.brand, ...Object.values(row.identifiers!)].join(' ').toLowerCase();
    if (!terms.every(term => search.includes(term))) { rejectRow('query_mismatch'); continue; }
    if (offers.has(row.externalId)) countQuality('duplicates');
    else offers.set(row.externalId, row);
  }
  return [...offers.values()];
}
