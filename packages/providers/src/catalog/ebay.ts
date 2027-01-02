import { CONDITIONS, expandConditionGroups, knownCurrency } from '@pc-scout/core';
import type { Condition, Money, RawListing, SearchContext, SearchQuery } from '@pc-scout/core';
import { countQuality, invalidLayout, rejectRow } from '../runtime/quality.js';
import { defineProvider } from './define.js';
import { browseExpiry, requireBrowse, ebayToken, invalidateEbayGrant } from './ebay-auth.js';
import { providerFetchJson, ProviderHttpError } from '../runtime/http.js';

const conditions: Record<string, Condition> = {
  '1000': 'new', '1500': 'new_other', '1750': 'new_other', '2000': 'refurb_manufacturer',
  '2010': 'refurb_seller', '2020': 'refurb_seller', '2030': 'refurb_seller',
  '2500': 'refurb_seller', '2750': 'used_like_new', '3000': 'used_good', '4000': 'used_good',
  '5000': 'used_good', '6000': 'used_fair', '7000': 'for_parts',
};
const rateLimit = { rps: 4, burst: 10 };

interface Amount {
  value?: string;
  currency?: string;
  convertedFromCurrency?: string;
  convertedFromValue?: string;
}

interface Summary {
  itemId?: string;
  itemWebUrl?: string;
  title?: string;
  shortDescription?: string;
  image?: { imageUrl?: string };
  additionalImages?: Array<{ imageUrl?: string }>;
  conditionId?: string;
  condition?: string;
  price?: Amount;
  priceDisplayCondition?: string;
  marketingPrice?: { originalPrice?: Amount };
  currentBidPrice?: Amount;
  bidCount?: number;
  buyingOptions?: string[];
  itemCreationDate?: string;
  itemEndDate?: string;
  itemLocation?: { country?: string; postalCode?: string; stateOrProvince?: string; city?: string };
  distanceFromPickupLocation?: { value?: string; unitOfMeasure?: string };
  seller?: { username?: string; feedbackPercentage?: string; sellerAccountType?: string };
  shippingOptions?: Array<{ shippingCost?: Amount }>;
  pickupOptions?: Array<{ pickupLocationType?: string }>;
}

// getItem adds seller-provided aspects and per-delivery inventory to a summary.
interface Detail extends Summary {
  lotSize?: number;
  reservePriceMet?: boolean;
  mpn?: string;
  gtin?: string;
  conditionDescription?: string;
  localizedAspects?: Array<{ name?: string; value?: string }>;
  estimatedAvailabilities?: Array<{
    estimatedAvailabilityStatus?: string;
    estimatedAvailableQuantity?: number;
    deliveryOptions?: string[];
  }>;
}

interface Page {
  itemSummaries?: Summary[];
  offset?: number;
  limit?: number;
  total?: number;
  next?: string;
}

function money(value?: Amount): Money | undefined {
  if (!value) return undefined;
  // A cross-border search can return a localized quote. Prefer the actual
  // listing amount, never pair a source value with the display currency.
  const source = value.convertedFromCurrency != null || value.convertedFromValue != null;
  const currency = source ? value.convertedFromCurrency : value.currency;
  const raw = source ? value.convertedFromValue : value.value;
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || !knownCurrency(currency)
    || typeof raw !== 'string' || !/^\d+(?:\.\d+)?$/.test(raw)) return undefined;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount > Number.MAX_SAFE_INTEGER / 100) return undefined;
  return { amount, currency };
}

function count(n?: number) {
  return n !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

function field(value: unknown, limit = 100) {
  return typeof value === 'string' ? value.trim().slice(0, limit) || undefined : undefined;
}

function utc(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)) return undefined;
  const time = Date.parse(value);
  // Date.parse alone silently rolls e.g. February 31 into March.
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19) ? value : undefined;
}

function locationOf(item: Summary) {
  const place = item.itemLocation;
  const distance = item.distanceFromPickupLocation;
  const unit = distance?.unitOfMeasure;
  const n = typeof distance?.value === 'string' && /^\d+(?:\.\d+)?$/.test(distance.value) ? Number(distance.value) : NaN;
  const distanceKm = !Number.isFinite(n) ? undefined : unit === 'km' ? n : unit === 'mi' ? n * 1.609344 : undefined;
  if (!place && distanceKm === undefined) return undefined;
  return {
    country: field(place?.country), city: field(place?.city), region: field(place?.stateOrProvince),
    postalCode: field(place?.postalCode), distanceKm,
  };
}

function pickupTerms(item: Summary) {
  if (!Array.isArray(item.pickupOptions)) return undefined;
  const types = item.pickupOptions.map(option => option?.pickupLocationType);
  if (types.includes('ARRANGED_LOCATION')) return 'Seller-arranged local pickup available';
  if (types.includes('STORE')) return 'In-store pickup available';
  return undefined;
}

function toListing(item: Summary): RawListing | undefined {
  if (typeof item?.itemId !== 'string' || !item.itemId.trim()) return rejectRow('missing_id');
  if (typeof item.itemWebUrl !== 'string' || !item.itemWebUrl) return rejectRow('invalid_link');
  if (typeof item.title !== 'string' || !item.title.trim()) return rejectRow('parse_drift');
  // Exclude any price subject to cart or checkout display restrictions.
  if (item.priceDisplayCondition) return rejectRow('not_offer');
  if (item.itemEndDate != null && !utc(item.itemEndDate)) return rejectRow('parse_drift');
  const options = Array.isArray(item.buyingOptions) ? item.buyingOptions : [];
  const bids = count(item.bidCount);
  const auction = options.includes('AUCTION') || !!item.currentBidPrice || (bids ?? 0) > 0;
  const currentBid = money(item.currentBidPrice);
  const listed = money(item.price);
  const price = currentBid ?? listed;
  if (!price || (item.currentBidPrice && !currentBid)) {
    const amount = item.currentBidPrice ?? item.price;
    const code = amount?.convertedFromCurrency ?? amount?.currency;
    return rejectRow(amount && (typeof code !== 'string' || !knownCurrency(code)) ? 'invalid_currency' : 'missing_price');
  }
  const shipping = (Array.isArray(item.shippingOptions) ? item.shippingOptions : []).map((o) => money(o?.shippingCost))
    .filter((v): v is Money => v?.currency === price.currency)
    .sort((a, b) => a.amount - b.amount)[0];
  const type = auction ? 'auction' : options.includes('CLASSIFIED_AD') ? 'classified'
    : options.includes('BEST_OFFER') ? 'best_offer' : 'fixed';
  const account = item.seller?.sellerAccountType;
  const percent = item.seller?.feedbackPercentage;
  const rating = typeof percent === 'string' && /^\d+(?:\.\d+)?$/.test(percent) && Number(percent) <= 100
    ? Number(percent) : undefined;

  return {
    externalId: item.itemId, url: item.itemWebUrl, title: item.title,
    description: field(item.shortDescription, 2000),
    images: [item.image?.imageUrl, ...(Array.isArray(item.additionalImages) ? item.additionalImages : []).map((img) => img?.imageUrl)],
    price, currency: price.currency, originalPrice: money(item.marketingPrice?.originalPrice),
    listingType: type, postedAt: utc(item.itemCreationDate), endsAt: item.itemEndDate,
    auction: auction ? {
      bids, endsAt: item.itemEndDate, currentBid: bids === 0 ? undefined : currentBid,
      openingBid: bids === 0 ? currentBid : undefined,
      buyItNow: options.includes('FIXED_PRICE') && listed?.currency === price.currency ? listed : undefined,
    } : undefined,
    conditionId: field(item.conditionId), condition: field(item.condition),
    shippingCost: shipping, freeShipping: shipping ? shipping.amount === 0 : undefined,
    // A missing shipping quote does not prove pickup is mandatory.
    pickupTerms: pickupTerms(item), pickupAvailable: pickupTerms(item) ? true : undefined,
    location: locationOf(item),
    seller: {
      name: field(item.seller?.username), ratingRaw: rating,
      type: account === 'BUSINESS' ? 'business' : account === 'INDIVIDUAL' ? 'private' : undefined,
      // eBay's net feedback score is not a count of reviews.
      ratingScale: 'percent',
    },
  };
}

function addDetails(row: RawListing, detail: Detail) {
  if (detail?.itemId !== row.externalId) invalidLayout('Unexpected eBay detail identity', 'parse_drift');
  const size = count(detail.lotSize);
  if (size !== undefined && size > 1) {
    row.lotSize = size;
    row.isLot = true;
  }
  const gtin = field(detail.gtin);
  const mpn = field(detail.mpn);
  row.identifiers = {
    gtin: gtin && /^(?:\d{8}|\d{12,14})$/.test(gtin) ? gtin : undefined,
    mpn: mpn && !/^(?:does not apply|unknown|n\/?a|none)$/i.test(mpn) ? mpn : undefined,
  };
  const aspects = Array.isArray(detail.localizedAspects) ? detail.localizedAspects : [];
  const warranty = aspects.find(a => /^(?:manufacturer warranty|seller warranty|warranty)$/i.test(field(a?.name) ?? ''));
  if (warranty && field(warranty.value)) row.warrantyTerms = field(warranty.name) + ' ' + field(warranty.value);
  row.damageNotes = field(detail.conditionDescription, 240);
  const end = utc(detail.itemEndDate);
  if (end) {
    row.endsAt = end;
    if (row.auction) row.auction.endsAt = end;
  }
  if (row.auction) {
    if (typeof detail.reservePriceMet === 'boolean') row.auction.reserveMet = detail.reservePriceMet;
    const latest = money(detail.currentBidPrice);
    if (latest && latest.amount > 0 && latest.currency === row.currency) {
      row.price = latest;
      row.auction.bids = count(detail.bidCount);
      row.auction.currentBid = row.auction.bids === 0 ? undefined : latest;
      row.auction.openingBid = row.auction.bids === 0 ? latest : undefined;
    }
    if (Array.isArray(detail.buyingOptions) && !detail.buyingOptions.includes('FIXED_PRICE')) row.auction.buyItNow = undefined;
  }
  const stocks = detail.estimatedAvailabilities;
  if (!Array.isArray(stocks) || !stocks.length) return;
  const available = stocks.filter(s => ['IN_STOCK', 'LIMITED_STOCK'].includes(s?.estimatedAvailabilityStatus ?? ''));
  if (stocks.every(s => s?.estimatedAvailabilityStatus === 'OUT_OF_STOCK')) {
    row.availability = 'unavailable';
    return;
  }
  // Estimated quantities can overlap across delivery options. Do not sum.
  if (stocks.length === 1) row.quantity = count(stocks[0]?.estimatedAvailableQuantity);
  if (!available.length || row.quantity === 0) return;
  row.availability = 'active';
  const local = ['SELLER_ARRANGED_LOCAL_PICKUP', 'IN_STORE_PICKUP'];
  if (available.some(s => Array.isArray(s.deliveryOptions) && s.deliveryOptions.some(o => local.includes(o)))) {
    row.pickupAvailable = true;
    row.pickupTerms ??= 'Local pickup available';
  }
  if (stocks.every(s => s?.estimatedAvailabilityStatus === 'OUT_OF_STOCK'
    || (Array.isArray(s?.deliveryOptions) && s.deliveryOptions.length && s.deliveryOptions.every(o => local.includes(o))))) {
    row.localPickupOnly = true;
    row.shippingCost = row.freeShipping = undefined;
    row.pickupTerms = 'Local pickup only';
  }
}

function paramsFor(query: SearchQuery, limit: number, region: string, now: number) {
  const category = query.mode === 'part' ? query.category : undefined;
  const fallback = category === 'memory' ? 'RAM' : category === 'storage' ? '(SSD,HDD,NVMe)'
    : category?.replaceAll('_', ' ') || 'computer';
  const terms = query.q?.trim() || fallback;
  const params = new URLSearchParams({ q: terms, limit: String(limit), fieldgroups: 'EXTENDED' });
  const options = { fixed: 'FIXED_PRICE', auction: 'AUCTION', best_offer: 'BEST_OFFER', classified: 'CLASSIFIED_AD' };
  const formats = Object.entries(options)
    .filter(([key]) => !query.listingTypes?.length || query.listingTypes.some((t) => t === key))
    .map(([, value]) => value);
  // Browse defaults to fixed-price listings only. Include auctions explicitly.
  const filters: string[] = [];
  if (formats.length) filters.push('buyingOptions:{' + formats.join('|') + '}');
  const requested = query.conditions?.length ? query.conditions : expandConditionGroups(query.conditionGroups ?? []);
  if (requested.length && !CONDITIONS.every(c => requested.includes(c))) {
    const codes = Object.keys(conditions).filter(id => requested.includes(conditions[id]!));
    if (codes.length) filters.push('conditionIds:{' + codes.join('|') + '}');
  }
  if (query.endingWithinHours !== undefined && query.endingWithinHours > 0) {
    const end = new Date(now + query.endingWithinHours * 3_600_000);
    if (Number.isFinite(end.getTime())) filters.push('itemEndDate:[..' + end.toISOString() + ']');
  }

  // Do not send the searcher's postal code across unrelated marketplaces.
  const postal = query.postalCode?.trim();
  const country = query.countries?.length === 1 ? query.countries[0]
    : query.regions?.length === 1 ? query.regions[0] : undefined;
  if (country === region && postal && /^[a-z0-9][a-z0-9 -]{0,11}$/i.test(postal)
    && query.radiusKm !== undefined && query.radiusKm > 0 && Number.isFinite(query.radiusKm)) {
    filters.push('deliveryOptions:{SELLER_ARRANGED_LOCAL_PICKUP}', 'pickupCountry:' + country,
      'pickupPostalCode:' + postal, 'pickupRadius:' + Math.ceil(query.radiusKm), 'pickupRadiusUnit:km');
    if (query.sort === 'distance') params.set('sort', 'distance');
  }
  if (filters.length) params.set('filter', filters.join(','));
  if (query.sort === 'ending_soonest') params.set('sort', 'endingSoonest');
  if (query.sort === 'newest') params.set('sort', 'newlyListed');
  return params;
}

async function browse<T>(providerId: string, region: string, locale: string, path: string, signal: AbortSignal) {
  const read = async (token: string) => {
    signal.throwIfAborted();
    const remaining = requireBrowse(region) - Date.now();
    if (remaining <= 0) throw new Error('Expired Browse approval');
    const result = await providerFetchJson<T>('https://api.ebay.com/buy/browse/v1/' + path, {
      providerId, ...rateLimit, strictOrigin: true, retries: 0, signal: AbortSignal.any([signal, AbortSignal.timeout(Math.min(remaining, 2_147_483_647))]),
      headers: {
        Authorization: 'Bearer ' + token, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_' + region,
        'Accept-Language': locale,
      },
    });
    requireBrowse(region);
    return result;
  };
  const token = await ebayToken(signal, region);
  try {
    return await read(token);
  } catch (error) {
    if (!(error instanceof ProviderHttpError) || error.status !== 401) throw error;
    invalidateEbayGrant(token);
    return read(await ebayToken(signal, region));
  }
}

// Browse cursors are arithmetic offsets within the same running query.
// Validate any returned positions but never forward the URL or credentials.
function validNext(next: string | undefined, expected: number, size: number) {
  if (next === undefined) return true;
  if (typeof next !== 'string' || !next || next.length > 8192) return false;
  let params: URLSearchParams;
  try { params = new URL(next, 'https://api.ebay.com').searchParams; }
  catch { return false; }
  return [['offset', String(expected)], ['limit', String(size)]].every(([key, value]) => {
    const supplied = params.getAll(key!);
    return !supplied.length || supplied.length === 1 && supplied[0] === value;
  });
}

async function fetchEbay(id: string, region: string, locale: string, ctx: SearchContext) {
  const max = Math.min(Math.max(Math.floor(ctx.limit), 0), 1000);
  const size = Math.min(max, 200);
  const params = paramsFor(ctx.query, size, region, ctx.now());
  const rows = new Map<string, RawListing>();
  const deadline = ctx.now() + ctx.budgetMs;
  const audit = { pages: 0, summaries: 0, duplicates: 0, detailsRequested: 0, detailsRead: 0,
    detailsOmitted: 0, withheld: 0, stop: 'end' };
  const partial = (stop: string) => {
    if (audit.stop === 'end') audit.stop = stop;
    ctx.progress?.({ phase: 'partial', fetched: rows.size, pages: audit.pages });
  };
  for (let page = 0; page < 5 && rows.size < max; page++) {
    const offset = page * size;
    params.set('offset', String(offset));
    let data: Page;
    try {
      ctx.signal.throwIfAborted();
      if (ctx.now() >= deadline) throw new DOMException('Page budget exhausted', 'AbortError');
      data = await browse<Page>(id, region, locale, 'item_summary/search?' + params, ctx.signal);
      if (!Array.isArray(data?.itemSummaries) && !(data?.total === 0 && data.itemSummaries === undefined)) {
        invalidLayout('Invalid eBay Browse response');
      }
    } catch (error) {
      if (!rows.size) throw error;
      partial('page_error');
      break;
    }
    const before = rows.size;
    const summaries = data.itemSummaries ?? [];
    audit.summaries += summaries.length;
    if ((data.offset !== undefined && data.offset !== offset) || (data.limit !== undefined && data.limit !== size) ||
        (data.total !== undefined && (!Number.isSafeInteger(data.total) || data.total < 0))) {
      if (summaries.length) rejectRow('parse_drift', summaries.length);
      partial('invalid_position');
      break;
    }
    audit.pages++;
    for (const [index, item] of summaries.entries()) {
      if (rows.size === max) {
        countQuality('capped', summaries.length - index);
        partial('row_limit');
        break;
      }
      const listing = toListing(item);
      if (!listing) continue;
      if (rows.has(listing.externalId)) {
        countQuality('duplicates');
        audit.duplicates++;
        // Keep the first result. Different amounts for one ID do not make
        // two independent observations or a fresh verification.
        const old = rows.get(listing.externalId)!;
        if (JSON.stringify([old.price, old.auction]) !== JSON.stringify([listing.price, listing.auction]))
          partial('conflicting_summary');
        continue;
      }
      rows.set(listing.externalId, listing);
    }
    ctx.progress?.({ fetched: rows.size, pages: page + 1 });
    // Advance by our own validated offsets. Never forward OAuth to a returned URL.
    if (audit.stop !== 'end') break;
    if (!validNext(data.next, offset + size, size)) { partial('invalid_continuation'); break; }
    const more = !!data.next || (data.total ?? 0) > offset + size;
    if (before === rows.size && (more || page > 0)) { partial('no_progress'); break; }
    if (!more) break;
    if (rows.size === max || page === 4) { partial('page_limit'); break; }
  }
  // Details cost additional Browse quota. Only enrich when explicitly enabled,
  // after deduplication, with the original deadline and trusted ID-derived URLs.
  const detailCandidates = rows.size;
  const limit = Number(process.env.EBAY_DETAIL_LIMIT);
  if (Number.isInteger(limit) && limit > 0 && limit <= 5 &&
      (audit.stop === 'end' || audit.stop === 'row_limit' || audit.stop === 'page_limit')) {
    for (const [key, row] of rows) {
      if (audit.detailsRequested === limit) break;
      if (ctx.signal.aborted || ctx.now() >= deadline) { partial('detail_deadline'); break; }
      if (!/^v1\|\d{1,20}\|\d{1,20}$/.test(key)) continue;
      audit.detailsRequested++;
      try {
        const detail = await browse<Detail>(id, region, locale, 'item/' + encodeURIComponent(key), ctx.signal);
        if (detail?.itemId !== key) invalidLayout('Unexpected eBay detail identity', 'parse_drift');
        audit.detailsRead++;
        if (detail.priceDisplayCondition) {
          audit.withheld++;
          rows.delete(key);
          rejectRow('not_offer');
        } else addDetails(row, detail);
      } catch {
        // A failed detail request is neither proof of sale nor zero stock.
        partial('detail_error');
        break;
      }
    }
  }
  requireBrowse(region);
  audit.detailsOmitted = detailCandidates - audit.detailsRead;
  const result = [...rows.values()];
  ctx.log('debug', 'eBay Browse completion', { ...audit, variants: result.length,
    fixedAsks: result.filter(r => r.listingType === 'fixed' || r.auction?.buyItNow).length,
    currentBids: result.filter(r => r.auction?.currentBid).length });
  return result;
}

export function ebayMarket(id: string, name: string, region: string, locale = 'en-' + region) {
  return defineProvider({
    definition: {
      id, name, tier: 'T1', cost: 'free_key', category: 'marketplace', regions: [region],
      kinds: ['pc', 'part'], nativeFacets: ['q', 'listingTypes', 'conditions', 'conditionGroups', 'endingWithinHours'], rateLimit,
      credentials: {
        env: ['EBAY_CLIENT_ID', 'EBAY_CLIENT_SECRET', 'PC_SCOUT_EBAY_BROWSE_APPROVAL'],
        configured: () => !!browseExpiry(region),
        howTo: 'Confirm free production Browse access, specific marketplaces, history rights and expiry. See docs/EBAY_BROWSE.md.', free: true,
      },
      notes: 'Regional Browse search requires approval. Detail requests are off by default.',
    },
    conditionMap: conditions,
    fixtureCount: 60,
    fetch(ctx) {
      // Canada and Belgium have two locales, but each is one offer namespace.
      const french = (region === 'CA' || region === 'BE') && process.env['EBAY_' + region + '_LANGUAGE'] === 'fr-' + region;
      return fetchEbay(id, region, french ? 'fr-' + region : locale, ctx);
    },
  });
}
