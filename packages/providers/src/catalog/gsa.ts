import { detectPartCategory, publicTerm, validEndDay, type RawListing, type SearchQuery } from '@pc-scout/core';
import { providerFetchJson } from '../runtime/http.js';
import { countQuality, invalidLayout, rejectRow } from '../runtime/quality.js';
import { decimal } from '../transports/offer-fields.js';
import { defineProvider } from './define.js';

const id = 'gsa-auctions';
const endpoint = 'https://api.gsa.gov/assets/gsaauctions/v2/auctions?format=JSON';
const rateLimit = { rps: 1, burst: 1 };
type RecordInput = Record<string, unknown>;

function matchesHardware(title: string, query: SearchQuery) {
  const text = title.toLowerCase();
  const terms = query.q?.trim().toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  if (!terms.every(term => text.includes(term))) return false;
  const computer = /\b(?:laptops?|notebooks?|desktop(?: computers?)?|workstations?|chromebooks?|optiplex|thinkpads?|thinkcentre|macbooks?|imacs?|poweredge|computer systems?|servers?)\b/i.test(title);
  const accessory = /\b(?:bags?|cases?|chargers?|carts?|docks?|adapters?|stands?|tables?|desks?|racks?|mounts?)\b/i.test(title);
  if (query.mode === 'pc') return computer && !accessory;
  if (computer && !accessory) return false;
  const category = detectPartCategory(text);
  return !!category && (!query.category || category === query.category);
}

function detailUrl(input: unknown) {
  if (typeof input !== 'string') return;
  try {
    const url = new URL(input);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port ||
        !/^(?:www\.)?gsaauctions\.gov$/.test(url.hostname) || url.pathname === '/') return;
    return url.href;
  } catch { return; }
}

function toLot(r: RecordInput, query: SearchQuery): RawListing | undefined {
  if (r.AuctionStatus !== 'A') return rejectRow('not_offer');
  const title = publicTerm(r.ItemName);
  if (!title) return rejectRow('parse_drift');
  if (!matchesHardware(title, query)) return rejectRow('query_mismatch');
  const sale = r.SaleNo;
  const lot = typeof r.LotNo === 'number' || typeof r.LotNo === 'string' ? String(r.LotNo) : '';
  if (typeof sale !== 'string' || !/^[a-z0-9-]{1,24}$/i.test(sale) || !/^\d{1,6}$/.test(lot)) return rejectRow('missing_id');
  const url = detailUrl(r.ItemDescURL);
  if (!url) return rejectRow('invalid_link');
  if (!validEndDay(r.AucEndDt)) return rejectRow('parse_drift');
  const bid = decimal(r.HighBidAmount);
  if (!bid || parseFloat(bid.toFixed(2)) !== bid) return rejectRow('missing_price');
  const reserve = decimal(r.Reserve);
  const state = publicTerm(r.PropertyState);
  // A sequence number identifies a lot. Neither sequence numbers nor bidder counts are quantities.
  const desc = Array.isArray(r.LotInfo) ? r.LotInfo.slice(0, 32)
    .map(line => publicTerm(line?.LotDescript)).filter(Boolean).join(' ') : '';
  const text = title + ' ' + desc;
  const pickup = /\b(?:local )?pick[- ]?up only\b/i.test(text) && !/\bnot (?:local )?pick[- ]?up only\b/i.test(text);
  const damage = text.match(/\b(?:for parts|not working|no power(?! supply| cord| adapter)|untested|broken|damaged|as[- ]is)\b/i);
  const fault = damage && !/\b(?:not|never|isn't)\s*$/i.test(text.slice(0, damage.index)) ? damage[0] : undefined;
  return {
    externalId: sale + ':' + Number(lot), url, title, currency: 'USD', price: bid,
    seller: { name: publicTerm(r.AgencyName), type: 'government' },
    isLot: true, availability: 'active', listingType: 'auction', endsOn: r.AucEndDt,
    auction: { currentBid: bid, reserveMet: reserve ? bid >= reserve : undefined },
    location: { city: publicTerm(r.PropertyCity), region: state && /^[A-Z]{2}$/.test(state) ? state : undefined },
    localPickupOnly: pickup || undefined, pickupTerms: pickup ? 'Pickup only' : undefined,
    damageNotes: fault, condition: fault ? 'for parts' : undefined,
    warrantyTerms: /\bno warranty\b/i.test(text) ? 'No warranty' : undefined,
  };
}

function personalKey() {
  const key = process.env.GSA_AUCTIONS_API_KEY?.trim();
  return key && !/\s/.test(key) && key.toUpperCase() !== 'DEMO_KEY' ? key : undefined;
}

export const gsaAuctions = defineProvider({
  definition: {
    id, name: 'GSA Auctions', tier: 'T1', cost: 'free_key', category: 'surplus', rateLimit,
    regions: ['US'], kinds: ['pc', 'part'], listingTypes: ['auction'], nativeFacets: [],
    unsupportedFilters: ['excludeLots', 'endingWithinHours', 'radiusKm', 'listedWithinHours', 'hasImages'],
    credentials: { configured: () => !!personalKey(), env: ['GSA_AUCTIONS_API_KEY'], howTo: 'Use an approved free api.data.gov key. Include bulk lots. Leave the closing-hour and pickup radius fields blank. See docs/GSA.md.', free: true },
    notes: 'One US federal surplus snapshot, filtered locally. Date-only closing evidence. Live status unverified.',
  },
  async fetch(ctx) {
    const key = personalKey();
    if (!key) throw Object.assign(new Error('Personal GSA API key required'), { code: 'needs_credentials' });
    const data = await providerFetchJson<{ results?: RecordInput[] }>(endpoint, {
      providerId: id, ...rateLimit, signal: ctx.signal, retries: 0,
      headers: { 'X-API-KEY': key, Accept: 'application/json' },
    });
    if (!Array.isArray(data?.results)) invalidLayout('Invalid GSA Auctions v2 response');
    const found = new Map<string, RawListing>();
    for (const record of data.results) {
      ctx.signal.throwIfAborted();
      if (!record || typeof record !== 'object') { rejectRow('unsupported_layout'); continue; }
      const row = toLot(record, ctx.query);
      if (!row) continue;
      if (found.has(row.externalId)) countQuality('duplicates');
      else found.set(row.externalId, row);
    }
    return [...found.values()];
  },
});
