import {
  CONDITIONS, PART_CATEGORIES, knownCurrency, normalizeListing, parsePrice, publicTerm,
  type Listing, type PartCategory, type RawListing, type SellerType,
} from '@pc-scout/core';
import { refurbTsv, secondarySources } from '@pc-scout/providers';
import type { CollectionRun } from './ledger.js';
import { observation } from './observation.js';

type Input = Record<string, unknown>;
const sellerTypes: SellerType[] = ['private', 'business', 'refurbisher', 'charity', 'government', 'marketplace', 'unknown'];
const conditionMap = Object.fromEntries(CONDITIONS.map(c => [c, c]));

function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw new RangeError(field);
}

function object(input: unknown): input is Input {
  return typeof input === 'object' && input !== null && !Array.isArray(input);
}

function timestamp(value: unknown) {
  check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value), 'time');
  const ms = Date.parse(value);
  check(Number.isSafeInteger(ms) && ms >= 0 && new Date(ms).toISOString() === (value.includes('.') ? value : value.slice(0, -1) + '.000Z'), 'time');
  return ms;
}

function count(n: unknown, minimum = 0) {
  check(typeof n === 'number' && Number.isSafeInteger(n) && n >= minimum && n <= 1_000_000, 'quantity');
  return n;
}

function lotQuantity(row: Input) {
  const size = row.lotSize === undefined ? undefined : count(row.lotSize, 1);
  if (row.manifest === undefined) return size;
  check(Array.isArray(row.manifest) && row.manifest.length > 0 && row.manifest.length <= 5000, 'manifest');
  // A manifest describes the contents of one lot. Ignore MSRP and line-level retail prices.
  let units = 0;
  for (const line of row.manifest) {
    check(object(line), 'manifest');
    units += count(line.qty, 1);
  }
  check(size === undefined || size === units, 'manifest');
  return count(units, 1);
}

function term(input: unknown) {
  if (input === undefined) return;
  const value = publicTerm(input);
  check(value, 'terms');
  return value;
}

function listing(input: unknown, host: string, lotsOnly: boolean): RawListing {
  check(object(input), 'row');
  const r = input;
  const { id, title, url, currency, format, availability, condition, sellerType, country, premiumPercent } = r;
  check(typeof id === 'string' && /^[\w][\w.:-]{0,119}$/.test(id), 'id');
  check(typeof title === 'string' && title.trim().length > 0 && title.length <= 500 && !/[<>@]|https?:/i.test(title), 'title');
  check(typeof url === 'string' && url.length <= 2048, 'link');
  let target: URL;
  try { target = new URL(url); } catch { throw new RangeError('link'); }
  check(target.protocol === 'https:' && !target.username && !target.password && !target.port &&
    target.hostname === host && target.pathname !== '/', 'link');
  check(typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) && knownCurrency(currency), 'currency');
  function money(n: unknown, positive = true) {
    check(typeof n === 'number' && n >= 0 && (!positive || n > 0), 'amount');
    const value = parsePrice(n, currency as string);
    check(value && value.amount === n, 'amount');
    return value;
  }
  check(format === 'auction' || format === 'fixed' || format === 'classified' || format === 'best_offer', 'format');
  const auction = format === 'auction';
  const lotSize = lotQuantity(r);
  check(r.priceBasis === 'lot' || r.priceBasis === 'unit', 'basis');
  check(r.priceBasis === 'lot' || (!lotsOnly && !r.manifest && (lotSize ?? 1) === 1), 'basis');
  check(availability === undefined || availability === 'active' || availability === 'removed' || availability === 'unavailable', 'availability');
  check(condition === undefined || typeof condition === 'string' && Object.hasOwn(conditionMap, condition), 'condition');
  check(sellerType === undefined || sellerTypes.some(s => s === sellerType), 'seller');
  check(country === undefined || typeof country === 'string' && /^[A-Z]{2}$/.test(country), 'location');
  check(premiumPercent === undefined || typeof premiumPercent === 'number' && premiumPercent >= 0 && premiumPercent <= 100, 'premium');
  check(r.pickup === undefined || r.pickup === 'only' || r.pickup === 'optional', 'pickup');
  check(r.pickup !== 'only' || r.shipping === undefined, 'pickup');
  const quantity = r.stock === undefined ? undefined : count(r.stock);
  check(quantity !== 0 || availability !== 'active', 'availability');
  const endsAt = r.endsAt === undefined ? undefined : new Date(timestamp(r.endsAt)).toISOString();
  const bids = r.bids === undefined ? undefined : count(r.bids);
  const currentBid = r.currentBid === undefined ? undefined : money(r.currentBid);
  const buyItNow = r.buyItNow === undefined ? undefined : money(r.buyItNow);
  const reserveMet = r.reserveMet;
  check(reserveMet === undefined || typeof reserveMet === 'boolean', 'reserve');
  if (auction) {
    check(r.price === undefined && (currentBid !== undefined) !== (r.openingBid !== undefined), 'auction');
    check(currentBid ? bids !== 0 : !bids, 'auction');
  } else {
    check([currentBid, r.openingBid, bids, buyItNow, reserveMet].every(v => v === undefined), 'auction');
  }
  return {
    externalId: id, title, url, currency, quantity, availability, listingType: format,
    price: currentBid ?? money(auction ? r.openingBid : r.price), endsAt,
    auction: auction ? { bids, currentBid, openingBid: currentBid ? undefined : money(r.openingBid), buyItNow, endsAt, reserveMet } : undefined,
    isLot: r.priceBasis === 'lot', lotSize, condition,
    buyerPremiumPercent: premiumPercent, buyerPremium: r.premium === undefined ? undefined : money(r.premium, false),
    localPickupOnly: r.pickup === 'only', pickupAvailable: r.pickup === 'optional',
    shippingCost: r.shipping === undefined ? undefined : money(r.shipping, false),
    pickupTerms: term(r.pickupTerms), damageNotes: term(r.damageNotes), warrantyTerms: term(r.warrantyTerms),
    location: { country, region: term(r.subdivision), city: term(r.city) },
    seller: { type: sellerType as SellerType | undefined },
    identifiers: { mpn: term(r.mpn), gtin: typeof r.gtin === 'string' && /^\d{8,14}$/.test(r.gtin) ? r.gtin : undefined },
  };
}

/** One licensed snapshot per source, country, kind, category and instant. No network reads. */
export function prepareSecondary(input: unknown, feed?: string, now = Date.now()) {
  check(object(input) && input.version === 1 && input.rights === 'authorized-for-local-history', 'permission');
  const { source, host, region, kind, category } = input;
  check(typeof source === 'string', 'source');
  const policy = secondarySources.get(source);
  check(policy, 'source');
  check(typeof host === 'string' && (host === policy.host || host === 'www.' + policy.host), 'host');
  check(typeof region === 'string' && /^[A-Z]{2}$/.test(region) &&
    (policy.regions.includes('*') || policy.regions.includes(region)), 'region');
  check(kind === 'pc' || kind === 'part', 'kind');
  check(category === undefined || (kind === 'part' && PART_CATEGORIES.some(c => c === category)), 'category');
  const time = timestamp(input.observedAt);
  check(time <= now, 'future');
  const supplier = input.supplier;
  check(typeof supplier === 'string' && /^[a-z0-9_]{1,36}$/.test(supplier), 'supplier');
  const id = 'import-' + source + '-' + region.toLowerCase() + '-' + supplier;
  const provider = { id, name: policy.name + ' (licensed file)', tier: 'T0', region };
  const counts = new Map<string, number>();
  function reject(code: string, n = 1) { if (n) counts.set(code, (counts.get(code) ?? 0) + n); }
  const rows = new Map<string, Listing>();
  const duplicated = new Set<string>();
  const accept = (raw: RawListing) => {
    const normalized = normalizeListing({ ...raw, category: category as PartCategory | undefined }, { provider, kind, conditionMap });
    check(normalized && observation(normalized), 'normalization');
    check(raw.isLot !== false || !normalized.isLot, 'basis');
    normalized.fetchedAt = new Date(time).toISOString();
    const key = normalized.externalId;
    if (duplicated.has(key) || rows.has(key)) {
      reject('duplicate', rows.delete(key) ? 2 : 1);
      duplicated.add(key);
    } else rows.set(key, normalized);
  };
  function attempt(parse: () => RawListing) {
    try { accept(parse()); }
    catch (error) {
      if (!(error instanceof RangeError)) throw error;
      reject(error.message);
    }
  }
  if (feed !== undefined) {
    check(policy.category === 'refurbisher' && input.offers === undefined, 'format');
    const result = refurbTsv(feed, host, time);
    reject('supplier_row', result.rejected);
    for (const raw of result.rows) attempt(() => raw);
  } else {
    check(Array.isArray(input.offers) && input.offers.length > 0 && input.offers.length <= 5000, 'offers');
    for (const row of input.offers) attempt(() => listing(row, host, !!policy.lotsOnly));
  }
  const batch = [...rows.values()];
  const run: CollectionRun = {
    id: ['import', id, kind, category ?? 'all', time].join(':'), mode: 'import', kind, outcome: 'completed',
    startedMs: time, finishedMs: time, batches: new Map([[id, batch]]),
    providers: [{ providerId: id, name: provider.name, tier: 'T0', cost: 'restricted', state: 'done',
      pages: 0, elapsedMs: 0, fetched: batch.length, kept: batch.length }],
  };
  return { run, id, accepted: batch.length, rejected: Object.fromEntries(counts) };
}
