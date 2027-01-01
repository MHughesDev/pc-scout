import {
  detectPartCategory, detectSystemType, publicTerm, validEndDay,
  type RawListing, type SearchContext,
} from '@pc-scout/core';
import { countQuality, rejectRow } from '../runtime/quality.js';
import { bidProwlId, bidProwlPage, bidProwlRate, record } from '../transports/bidprowl.js';
import { defineProvider } from './define.js';

const states = new Set(('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO ' +
  'MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI').split(' '));

function positive(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
}

function dollars(cents: unknown) {
  if (positive(cents) && Math.round(cents / 100 * 100) === cents) return cents / 100;
}

function instant(value: unknown): value is string {
  return typeof value === 'string' && validEndDay(value.slice(0, 10)) &&
    /^.{10}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{3})?Z$/.test(value);
}

function relevant(title: string, { query }: SearchContext) {
  const text = title.toLowerCase();
  // Upstream relevance includes description-only hits and accessory listings.
  if (!query.q?.trim().toLowerCase().split(/\s+/).every(word => text.includes(word))) return false;
  const system = detectSystemType(text) || /\b(?:laptops?|notebooks?|desktops?|chromebooks?|poweredge|proliant|servers?|workstations?|computers?|macbooks?|imacs?|thinkpads?)\b/.test(text);
  if (query.mode === 'pc') {
    return !!system && !/\b(?:bags?|carts?|covers?|cases?|cables?|chargers?|docks?|adapters?|power suppl(?:y|ies)|batter(?:y|ies)|bezels?|rails?|racks?|desks?|stands?|mounts?|monitors?|motherboards?|keyboards?|projectors?|switches)\b/.test(text);
  }
  const part = detectPartCategory(text);
  return !system && !!part && (!query.category || query.category === part);
}

function lot(input: unknown, ctx: SearchContext): RawListing | undefined {
  if (!record(input)) return rejectRow('unsupported_layout');
  if (input.status !== 'active' || input.bid_is_per_unit !== false || !positive(input.num_bids)) {
    return rejectRow('not_offer');
  }
  if (!instant(input.end_date) || (input.start_date != null && !instant(input.start_date))) {
    return rejectRow('parse_drift');
  }
  const now = ctx.now();
  if (Date.parse(input.end_date) <= now || (input.start_date && Date.parse(input.start_date) > now)) {
    return rejectRow('not_offer');
  }
  if (typeof input.id !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(input.id)) {
    return rejectRow('missing_id');
  }
  if (typeof input.bidprowl_url !== 'string' || !/^https:\/\/bidprowl\.com\/listing\/[a-z0-9][a-z0-9-]{0,499}$/.test(input.bidprowl_url)) {
    return rejectRow('invalid_link');
  }
  if (typeof input.state !== 'string' || !states.has(input.state) || input.category !== 'electronics') {
    return rejectRow('query_mismatch');
  }
  if (input.currency != null && input.currency !== 'USD') return rejectRow('invalid_currency');
  const amount = dollars(input.current_bid_cents);
  if (!amount) return rejectRow('missing_price');
  const title = publicTerm(input.title);
  if (!title) return rejectRow('parse_drift');
  if (!relevant(title, ctx)) return rejectRow('query_mismatch');
  const opening = dollars(input.starting_bid_cents);
  const buyNow = dollars(input.buy_now_cents);
  return {
    externalId: input.id.toLowerCase(), title, url: input.bidprowl_url,
    listingType: 'auction', price: amount, currency: 'USD', isLot: true,
    availability: 'active', endsAt: input.end_date,
    lotSize: positive(input.quantity) && input.quantity_approx === false && input.quantity_unit === 'item'
      ? input.quantity : undefined,
    location: { country: 'US', region: input.state, city: publicTerm(input.city) },
    auction: {
      bids: input.num_bids, currentBid: amount, endsAt: input.end_date,
      openingBid: opening && opening <= amount ? { amount: opening, currency: 'USD' } : undefined,
      buyItNow: buyNow && buyNow > amount ? buyNow : undefined,
    },
  };
}

export const bidProwl = defineProvider({
  definition: {
    // The developer page advertises a free tool, but the current robots
    // policy excludes its path. Keep historical IDs, never plan the request.
    enabled: false, disabledReason: 'BidProwl excludes /api/ in robots.txt. Awaiting explicit resolution. See docs/BIDPROWL.md.',
    id: bidProwlId, name: 'BidProwl (US surplus)', tier: 'T1', cost: 'free_open', category: 'surplus',
    homepage: 'https://bidprowl.com', regions: ['US'], currency: 'USD', kinds: ['pc', 'part'],
    listingTypes: ['auction'], requiresKeyword: true, nativeFacets: ['q'], rateLimit: bidProwlRate,
    unsupportedFilters: ['excludeLots', 'radiusKm', 'listedWithinHours', 'hasImages', 'localPickupOnly'],
    notes: 'One page of whole-lot US electronics auctions with bids. Verify terms and deadline with the auctioneer.',
  },
  probeQuery: { mode: 'pc', q: 'PowerEdge', listingTypes: ['auction'], excludeLots: false },
  async fetch(ctx) {
    const listings = await bidProwlPage(ctx);
    const found = new Map<string, RawListing>();
    for (const row of listings) {
      ctx.signal.throwIfAborted();
      const item = lot(row, ctx);
      if (!item) continue;
      if (found.has(item.externalId)) countQuality('duplicates');
      else found.set(item.externalId, item);
    }
    return [...found.values()];
  },
});
