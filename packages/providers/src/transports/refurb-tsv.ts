import { parsePrice, type Money, type RawListing } from '@pc-scout/core';
import { decimal, offerId } from './offer-fields.js';

const required = ['id', 'title', 'link', 'price', 'availability', 'condition'];
const supported = new Set([...required, 'brand', 'mpn', 'gtin', 'description', 'multipack', 'is_bundle',
  'sale_price', 'sale_price_effective_date', 'expiration_date', 'installment', 'subscription_cost']);

/** Spreadsheet TSV, including quoted tabs, line breaks and escaped double quotes.
 * Reject malformed framing rather than shifting a price into another column. */
function* records(input: string): Generator<string[]> {
  let fields: string[] = [];
  let i = input.startsWith('\uFEFF') ? 1 : 0;
  for (;;) {
    if (fields.length >= 256) throw new RangeError('Too many TSV columns');
    if (input[i] === '"') {
      const start = ++i;
      for (;;) {
        const end = input.indexOf('"', i);
        if (end === -1) throw new Error('Unterminated TSV field');
        i = end + 1;
        if (input[i] === '"') { i++; continue; }
        fields.push(input.slice(start, end).replaceAll('""', '"'));
        break;
      }
    } else {
      const start = i;
      while (i < input.length && input[i] !== '\t' && input[i] !== '\n' && input[i] !== '\r') i++;
      fields.push(input.slice(start, i));
    }
    if (input[i] === '\t') { i++; continue; }
    if (input[i] === '\r') i++;
    if (i < input.length && input[i++] !== '\n') throw new Error('Invalid TSV field boundary');
    yield fields;
    if (i >= input.length) return;
    fields = [];
  }
}

function amount(text: string): Money | undefined {
  const match = /^(\d+(?:\.\d{1,4})?) ([A-Z]{3})$/.exec(text);
  if (!match) return;
  const value = decimal(match[1]);
  if (!value) return;
  // Never reinterpret a decimal point as a thousands separator or round sub-minor units.
  const parsed = parsePrice(value, match[2]!);
  if (parsed?.amount === value) return parsed;
}

function instant(text: string): number {
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:0\d|1[0-3]):?[0-5]\d|[+-]14:?00)$/.exec(text);
  if (!match) return NaN;
  const day = new Date(match[1]!);
  if (!Number.isFinite(day.valueOf()) || !day.toISOString().startsWith(match[1]!)) return NaN;
  return Date.parse(text);
}

type Field = (name: string) => string;

function offerPrice(get: Field, observed: number) {
  const regular = amount(get('price'));
  const discount = get('sale_price');
  const period = get('sale_price_effective_date');
  if (!regular || period && !discount) return;
  if (discount) {
    const sale = amount(discount);
    if (!sale || sale.currency !== regular.currency || sale.amount >= regular.amount) return;
    if (period) {
      const bounds = period.split('/');
      if (bounds.length !== 2) return;
      const start = instant(bounds[0]!.trim());
      const end = instant(bounds[1]!.trim());
      if (!(start < end)) return;
      if (observed < start || observed >= end) return { price: regular };
    }
    return { price: sale, originalPrice: regular };
  }
  return { price: regular };
}

function landingPage(value: string, host: string): string | undefined {
  if (value.length > 2000 || /[\s\\]/.test(value)) return;
  try {
    const link = new URL(value);
    if (link.protocol !== 'https:' || link.username || link.password || link.port || link.hostname !== host) return;
    for (const name of [...link.searchParams.keys()]) {
      if (/^(utm_\w+|gclid|fbclid)$/i.test(name)) link.searchParams.delete(name);
      else if (!/^(?:variant|sku|id|product_id|color|size)$/i.test(name)) return;
    }
    link.hash = '';
    return link.href;
  } catch { return; }
}

function gtin(code: string): string | undefined {
  if (!/^(?:\d{8}|\d{12,14})$/.test(code) || /^0+$/.test(code)) return;
  const sum = [...code].reverse().reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0);
  return sum % 10 === 0 ? code : undefined;
}

function offer(id: string, get: Field, host: string, observed: number): RawListing | undefined {
  const title = get('title').replace(/\s+/g, ' ');
  const condition = get('condition').toLowerCase();
  const status = get('availability').toLowerCase();
  const bundle = get('is_bundle').toLowerCase();
  const count = get('multipack');
  if (!title || title.length > 150 || /\b(?:bundle|mixed lot)\b/i.test(title)) return;
  if (condition !== 'used' && condition !== 'refurbished') return;
  if (status !== 'in_stock' && status !== 'out_of_stock') return;
  if (get('installment') || get('subscription_cost') || (bundle && bundle !== 'no' && bundle !== 'false')) return;
  if (count && (!/^[1-9]\d{0,5}$/.test(count) || Number(count) < 2)) return;
  if (get('expiration_date') && !(observed < instant(get('expiration_date')))) return;
  const url = landingPage(get('link'), host);
  const pricing = offerPrice(get, observed);
  if (!url || !pricing) return;
  const brand = get('brand');
  const mpn = get('mpn');
  return {
    externalId: id, title, url, condition, listingType: 'fixed',
    description: get('description').replace(/\s+/g, ' ').slice(0, 2000) || undefined,
    ...pricing, currency: pricing.price.currency,
    availability: status === 'in_stock' ? 'active' : 'unavailable',
    isLot: count ? true : undefined, lotSize: count ? Number(count) : undefined,
    identifiers: { gtin: gtin(get('gtin')), mpn: mpn && mpn.length <= 70 ? mpn : undefined },
    structured: brand && brand.length <= 70 ? { brand } : undefined,
  };
}

/** Read one supplier's authorized offline Merchant Center export. No URL is fetched.
 * The caller scopes IDs to supplier/market and records the observation time. */
export function refurbTsv(input: string, host: string, observedMs: number): { rows: RawListing[]; rejected: number } {
  if (Buffer.byteLength(input) > 5 * 1024 * 1024) throw new RangeError('TSV exceeds 5 MiB');
  if (/[\0\uFFFD]/.test(input)) throw new Error('Invalid TSV encoding');
  if (!Number.isSafeInteger(observedMs) || observedMs < 0 || observedMs > 8.64e15) throw new Error('Invalid observation time');
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new Error('Expected a supplier hostname');
  const file = records(input);
  const header = file.next().value as string[];
  const columns = new Map<string, number>();
  header.forEach((cell, index) => {
    const key = cell.trim().toLowerCase();
    if (!supported.has(key)) return;
    if (columns.has(key)) throw new Error('Duplicate TSV attribute');
    columns.set(key, index);
  });
  if (!required.every(key => columns.has(key))) throw new Error('Missing required TSV attributes');

  let total = 0;
  const seen = new Set<string>();
  const rows = new Map<string, RawListing>();
  for (const fields of file) {
    if (++total > 5000) throw new RangeError('TSV exceeds 5000 records');
    if (fields.length !== header.length) continue;
    const get = (key: string) => fields[columns.get(key) ?? -1]?.trim() ?? '';
    const id = offerId(get('id'));
    if (!id || id.length > 50 || /[\u0000-\u001F\u007F]/.test(id)) continue;
    // A conflicting second price or stock state should never win by row order.
    if (seen.has(id)) { rows.delete(id); continue; }
    seen.add(id);
    const row = offer(id, get, host.toLowerCase(), observedMs);
    if (row) rows.set(id, row);
  }
  return { rows: [...rows.values()], rejected: total - rows.size };
}
