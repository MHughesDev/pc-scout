import type { Condition, Money, RawListing, SearchContext, SearchQuery } from '@pc-scout/core';
import { countQuality, invalidLayout, rejectRow } from '../runtime/quality.js';
import { defineProvider } from './define.js';
import { ebayToken, invalidateEbayGrant } from './ebay-auth.js';
import { getJson } from '../transports/rest-json.js';
import { ProviderHttpError } from '../runtime/http.js';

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
  marketingPrice?: { originalPrice?: Amount };
  currentBidPrice?: Amount;
  bidCount?: number;
  buyingOptions?: string[];
  itemCreationDate?: string;
  itemEndDate?: string;
  itemLocation?: { country?: string; postalCode?: string };
  seller?: { username?: string; feedbackPercentage?: string };
  shippingOptions?: Array<{ shippingCost?: Amount }>;
  pickupOptions?: unknown[];
}

interface Page {
  itemSummaries?: Summary[];
  total?: number;
  next?: string;
}

function money(value?: Amount): Money | undefined {
  if (!value || !/^[A-Z]{3}$/.test(value.currency ?? '') || !/^\d+(?:\.\d+)?$/.test(value.value ?? '')) return undefined;
  const amount = Number(value.value);
  if (!Number.isFinite(amount) || amount > Number.MAX_SAFE_INTEGER / 100) return undefined;
  return { amount, currency: value.currency! };
}

function toListing(item: Summary): RawListing | undefined {
  if (typeof item?.itemId !== 'string' || !item.itemId.trim()) return rejectRow('missing_id');
  if (typeof item.itemWebUrl !== 'string' || !item.itemWebUrl) return rejectRow('invalid_link');
  if (typeof item.title !== 'string' || !item.title.trim()) return rejectRow('parse_drift');
  const options = Array.isArray(item.buyingOptions) ? item.buyingOptions : [];
  const auction = options.includes('AUCTION') || !!item.currentBidPrice;
  const currentBid = money(item.currentBidPrice);
  const listed = money(item.price);
  const price = currentBid ?? listed;
  if (!price || (item.currentBidPrice && !currentBid)) {
    const amount = item.currentBidPrice ?? item.price;
    return rejectRow(amount && !/^[A-Z]{3}$/.test(amount.currency ?? '') ? 'invalid_currency' : 'missing_price');
  }
  const shipping = (Array.isArray(item.shippingOptions) ? item.shippingOptions : []).map((o) => money(o?.shippingCost))
    .filter((v): v is Money => v?.currency === price.currency)
    .sort((a, b) => a.amount - b.amount)[0];
  const type = auction ? 'auction' : options.includes('CLASSIFIED_AD') ? 'classified'
    : options.includes('BEST_OFFER') ? 'best_offer' : 'fixed';

  return {
    externalId: item.itemId, url: item.itemWebUrl, title: item.title,
    description: item.shortDescription,
    images: [item.image?.imageUrl, ...(Array.isArray(item.additionalImages) ? item.additionalImages : []).map((img) => img?.imageUrl)],
    price, currency: price.currency, originalPrice: money(item.marketingPrice?.originalPrice),
    listingType: type, postedAt: item.itemCreationDate, endsAt: item.itemEndDate,
    auction: auction ? {
      bids: item.bidCount, endsAt: item.itemEndDate, currentBid,
      buyItNow: options.includes('FIXED_PRICE') ? listed : undefined,
    } : undefined,
    conditionId: item.conditionId, condition: item.condition,
    shippingCost: shipping, freeShipping: shipping ? shipping.amount === 0 : undefined,
    localPickupOnly: item.pickupOptions?.length && !item.shippingOptions?.length ? true : undefined,
    location: item.itemLocation ? { country: item.itemLocation.country, postalCode: item.itemLocation.postalCode } : undefined,
    seller: {
      name: item.seller?.username, ratingRaw: item.seller?.feedbackPercentage,
      // eBay's net feedback score is not a count of reviews.
      ratingScale: 'percent',
    },
  };
}

function paramsFor(query: SearchQuery, limit: number) {
  const terms = query.q?.trim() || (query.mode === 'part' ? query.category?.replaceAll('_', ' ') : '') || 'computer';
  const params = new URLSearchParams({ q: terms, limit: String(limit) });
  const options = { fixed: 'FIXED_PRICE', auction: 'AUCTION', best_offer: 'BEST_OFFER', classified: 'CLASSIFIED_AD' };
  const formats = Object.entries(options)
    .filter(([key]) => !query.listingTypes?.length || query.listingTypes.some((t) => t === key))
    .map(([, value]) => value);
  // Browse defaults to fixed-price listings only. Include auctions explicitly.
  if (formats.length) params.set('filter', 'buyingOptions:{' + formats.join('|') + '}');
  if (query.sort === 'ending_soonest') params.set('sort', 'endingSoonest');
  if (query.sort === 'newest') params.set('sort', 'newlyListed');
  return params;
}

async function fetchPage(providerId: string, region: string, params: URLSearchParams, signal: AbortSignal) {
  const read = (token: string) => {
    signal.throwIfAborted();
    return getJson<Page>('https://api.ebay.com/buy/browse/v1/item_summary/search?' + params, {
      providerId, rateLimit, signal,
      headers: {
        Authorization: 'Bearer ' + token, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_' + region,
        'Accept-Language': region === 'DE' ? 'de-DE' : 'en-' + region,
      },
    });
  };
  const token = await ebayToken(signal);
  try {
    return await read(token);
  } catch (error) {
    if (!(error instanceof ProviderHttpError) || error.status !== 401) throw error;
    invalidateEbayGrant(token);
    return read(await ebayToken(signal));
  }
}

async function fetchEbay(id: string, region: string, ctx: SearchContext) {
  const max = Math.min(Math.max(Math.floor(ctx.limit), 0), 1000);
  const size = Math.min(max, 200);
  const params = paramsFor(ctx.query, size);
  const rows = new Map<string, RawListing>();
  const deadline = ctx.now() + ctx.budgetMs;
  for (let page = 0; page < 5 && rows.size < max; page++) {
    const offset = page * size;
    params.set('offset', String(offset));
    let data: Page;
    try {
      ctx.signal.throwIfAborted();
      if (ctx.now() >= deadline) throw new DOMException('Page budget exhausted', 'AbortError');
      data = await fetchPage(id, region, params, ctx.signal);
      if (!Array.isArray(data?.itemSummaries) && !(data?.total === 0 && data.itemSummaries === undefined)) {
        invalidLayout('Invalid eBay Browse response');
      }
    } catch (error) {
      if (!rows.size) throw error;
      ctx.progress?.({ phase: 'partial', fetched: rows.size, pages: page });
      break;
    }
    const before = rows.size;
    const summaries = data.itemSummaries ?? [];
    for (const [index, item] of summaries.entries()) {
      if (rows.size === max) {
        countQuality('capped', summaries.length - index);
        ctx.progress?.({ phase: 'partial', pages: page + 1 });
        break;
      }
      const listing = toListing(item);
      if (!listing) continue;
      if (rows.has(listing.externalId)) countQuality('duplicates');
      rows.set(listing.externalId, listing);
    }
    ctx.progress?.({ fetched: rows.size, pages: page + 1 });
    // Advance by our own validated offsets. Never forward OAuth to a returned URL.
    if (!data.next && (data.total ?? 0) <= offset + size) break;
    if (before === rows.size || rows.size === max || page === 4) {
      ctx.progress?.({ phase: 'partial', pages: page + 1 });
      break;
    }
  }
  return [...rows.values()];
}

export function ebayMarket(id: string, name: string, region: string) {
  return defineProvider({
    definition: {
      id, name, tier: 'T1', cost: 'free_key', category: 'marketplace', regions: [region],
      kinds: ['pc', 'part'], nativeFacets: ['q', 'listingTypes'], rateLimit,
      credentials: {
        env: ['EBAY_CLIENT_ID', 'EBAY_CLIENT_SECRET'], howTo: 'Configure an eBay production keyset with Browse access', free: true,
      },
      notes: 'Regional Browse search. Shipping estimates depend on available delivery details.',
    },
    conditionMap: conditions,
    fixtureCount: 60,
    fetch: (ctx) => fetchEbay(id, region, ctx),
  });
}
