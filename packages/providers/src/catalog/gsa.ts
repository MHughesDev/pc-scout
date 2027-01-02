import { detectPartCategory, endDayPassed, publicTerm, validEndDay, type RawListing, type SearchQuery } from '@pc-scout/core';
import { providerFetchJson } from '../runtime/http.js';
import { countQuality, invalidLayout, rejectRow } from '../runtime/quality.js';
import { decimal, publicProductLink } from '../transports/offer-fields.js';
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
    return publicProductLink(url);
  } catch { return; }
}

function toLot(r: RecordInput, query: SearchQuery): RawListing | undefined {
  if (r.AuctionStatus !== 'A') return rejectRow('not_offer');
  const title = publicTerm(r.ItemName);
  if (!title) return rejectRow('parse_drift');
  if (!matchesHardware(title, query)) return rejectRow('query_mismatch');
  const sale = r.SaleNo;
  const lot = typeof r.LotNo === 'number' || typeof r.LotNo === 'string' ? String(r.LotNo) : '';
  if (typeof sale !== 'string' || !/^[a-z0-9-]{1,24}$/i.test(sale) || (!/^\d{1,6}$/.test(lot) || Number(lot) === 0)) return rejectRow('missing_id');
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

/**
 * Inspect one complete feed before search limits. Only sanitized positive whole-lot bids
 * survive. Keep elapsed lots available for history, behind the active lots at the cap.
 */
export function reconcileGsa(records: unknown[], query: SearchQuery, asOf: number, signal?: AbortSignal) {
  if (!Number.isSafeInteger(asOf) || asOf < 0) throw Error('Invalid GSA review clock');
  const candidates = new Map<string, { row: RawListing; copies: number; conflict: boolean }>();
  const counts = { input: records.length, excluded: 0, conflictingRows: 0, duplicates: 0,
    activeBids: 0, endedBids: 0, unmatched: 0, zeroBids: 0, previews: 0 };
  for (const record of records) {
    signal?.throwIfAborted();
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      counts.excluded++;
      rejectRow('unsupported_layout');
      continue;
    }
    const input = record as RecordInput;
    const row = toLot(input, query);
    if (!row) {
      counts.excluded++;
      const title = publicTerm(input.ItemName);
      if (input.AuctionStatus === 'P') counts.previews++;
      else if (input.AuctionStatus === 'A' && title) {
        if (!matchesHardware(title, query)) counts.unmatched++;
        else if (decimal(input.HighBidAmount) === 0) counts.zeroBids++;
      }
      continue;
    }
    const existing = candidates.get(row.externalId);
    if (!existing) candidates.set(row.externalId, { row, copies: 1, conflict: false });
    else {
      existing.copies++;
      if (JSON.stringify(existing.row) !== JSON.stringify(row)) existing.conflict = true;
    }
  }
  const current: RawListing[] = [], elapsed: RawListing[] = [];
  for (const { row, copies, conflict } of candidates.values()) {
    if (conflict) {
      rejectRow('parse_drift', copies);
      counts.conflictingRows += copies;
      continue;
    }
    counts.duplicates += copies - 1;
    (endDayPassed(row.endsOn!, asOf) ? elapsed : current).push(row);
  }
  countQuality('duplicates', counts.duplicates);
  counts.activeBids = current.length;
  counts.endedBids = elapsed.length;
  return { rows: current.concat(elapsed), counts };
}

function approvedAccess() {
  const key = process.env.GSA_AUCTIONS_API_KEY?.trim();
  if (!key || !/^[A-Za-z0-9_-]+$/.test(key) || key.toUpperCase() === 'DEMO_KEY') return;
  const day = /^free-us-comparison-and-history-through:(.+)$/.exec(process.env.PC_SCOUT_GSA_APPROVAL ?? '')?.[1];
  if (!validEndDay(day)) return;
  const expiry = Date.parse(day) + 86_400_000;
  return Date.now() < expiry ? { key, expiry } : undefined;
}

export const gsaAuctions = defineProvider({
  definition: {
    id, name: 'GSA Auctions', tier: 'T1', cost: 'free_key', category: 'surplus', rateLimit,
    regions: ['US'], kinds: ['pc', 'part'], listingTypes: ['auction'], nativeFacets: [],
    unsupportedFilters: ['excludeLots', 'endingWithinHours', 'radiusKm', 'listedWithinHours', 'hasImages'],
    credentials: { configured: () => !!approvedAccess(), env: ['GSA_AUCTIONS_API_KEY', 'PC_SCOUT_GSA_APPROVAL'], howTo: 'Confirm free US comparison and history rights with an expiry, plus a personal api.data.gov key. Include bulk lots. Leave the closing-hour and pickup radius fields blank. See docs/GSA.md.', free: true },
    notes: 'One US federal surplus snapshot, filtered locally. Date-only closing evidence. Live status unverified.',
  },
  async fetch(ctx) {
    const approval = approvedAccess();
    if (!approval) throw Object.assign(new Error('Approved GSA access required'), { code: 'needs_credentials' });
    // Cover rate-limiter and reservation waits too. A stale approval cannot authorize a queued read.
    const remaining = approval.expiry - Date.now();
    if (remaining <= 0) throw Object.assign(new Error('Expired GSA access'), { code: 'needs_credentials' });
    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(Math.min(remaining, 2_147_483_647))]);
    const data = await providerFetchJson<{ results?: RecordInput[] }>(endpoint, {
      providerId: id, ...rateLimit, signal, retries: 0, strictOrigin: true,
      headers: { 'X-API-KEY': approval.key, Accept: 'application/json' },
    });
    if (approvedAccess()?.key !== approval.key) throw new Error('GSA approval expired or changed');
    if (!Array.isArray(data?.results)) invalidLayout('Invalid GSA Auctions v2 response');
    const { rows, counts } = reconcileGsa(data.results, ctx.query, ctx.now(), signal);
    if (counts.conflictingRows) ctx.progress?.({ phase: 'partial', pages: 1 });
    return rows;
  },
});
