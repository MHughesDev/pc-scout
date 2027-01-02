import type { Listing, SearchQuery } from '../types/index.js';
import { comparePrice } from './quote.js';
import { canonicalUrl } from '../dedupe/cluster.js';
import { matchTokens } from '../parse/text.js';
import { CONDITION_RANK } from '../taxonomy/condition.js';

/** Relevance: token overlap between query and title/specs, spec-boosted. */
function relevance(listing: Listing, queryTokens: string[]): number {
  if (!queryTokens.length) return 0.5;
  const titleTokens = new Set(matchTokens(listing.title));
  let hits = 0;
  for (const t of queryTokens) if (titleTokens.has(t)) hits++;
  const base = hits / queryTokens.length;

  let specBoost = 0;
  const specText = matchTokens(
    listing.kind === 'pc'
      ? [listing.specs.kind === 'pc' ? listing.specs.cpu?.model : '', listing.specs.kind === 'pc' ? listing.specs.gpu?.model : ''].join(' ')
      : [listing.specs.kind === 'part' ? listing.specs.model ?? listing.specs.mpn : ''].join(' '),
  );
  const specSet = new Set(specText);
  for (const t of queryTokens) if (specSet.has(t)) specBoost += 0.15;

  return Math.max(0, Math.min(1, base * 0.8 + Math.min(specBoost, 0.3)));
}

/** Trust: seller reputation + provider tier + listing completeness. */
function trust(listing: Listing): number {
  let score = 0.5;
  if (listing.seller.rating !== undefined) score = 0.3 + listing.seller.rating * 0.5;
  if (listing.seller.topRated) score += 0.1;
  if (listing.seller.type === 'retailer' || listing.seller.type === 'business') score += 0.05;
  if (listing.images.length >= 2) score += 0.05;
  if ((listing.description?.length ?? 0) > 80) score += 0.05;
  // Penalize classic scam smell: brand-new-priced listing, single stock-style
  // image, zero seller history.
  if (
    listing.condition === 'new' &&
    listing.images.length <= 1 &&
    (listing.seller.ratingCount ?? 0) === 0 &&
    listing.seller.type === 'private'
  ) {
    score -= 0.25;
  }
  return Math.max(0, Math.min(1, score));
}

export interface Cohort {
  /** Spec signature to sorted delivered amounts in one comparison currency. */
  currency: string;
  prices: Map<string, number[]>;
}

export function buildCohort(listings: Listing[], currency = 'USD'): Cohort {
  const map = new Map<string, number[]>();
  const seen = new Set<string>();
  for (const l of listings) {
    const sig = specSignature(l);
    const amount = comparableAmount(l, currency);
    if (!sig || amount === undefined) continue;
    const key = JSON.stringify([sig, canonicalUrl(l.url), l.seller.name?.toLowerCase()]);
    if (seen.has(key) || seen.has(l.id)) continue;
    seen.add(key);
    seen.add(l.id);
    (map.get(sig) ?? map.set(sig, []).get(sig)!).push(amount);
  }
  for (const arr of map.values()) arr.sort((a, b) => a - b);
  return { prices: map, currency };
}

function comparableAmount(l: Listing, currency: string): number | undefined {
  if (l.listingType !== 'fixed' || !l.totalPrice || l.conditionKnown === false ||
      l.isLot || l.buyerPremium || l.buyerPremiumPercent || l.damageNotes ||
      l.flags.includes('bundle') || l.flags.includes('lot') || l.quantity === 0) return undefined;
  const amount = comparePrice(l,'with_shipping',currency).amount?.amount;
  return amount !== undefined && amount > 0 ? amount : undefined;
}

/** A stable comparison key, independent of seller identity. Keep every
 * offer in the result even when its data is too sparse for a price claim. */
export function specSignature(l: Listing): string | null {
  const s = l.specs;
  const ram = s.memory;
  const variant = [ram?.type, ram?.totalGB, ram?.modules, ram?.moduleGB, ram?.formFactor,
    ram?.speedMTs, ram?.cas, ram?.registered, ram?.ecc];
  const shared = [l.conditionKnown === false ? 'unknown' : l.condition, l.listingType,
    l.location?.country ?? l.provider.region ?? l.price.currency];
  if (s.kind === 'pc') {
    if (!s.cpu?.model || !s.gpu || (!s.gpu.modelId && !s.gpu.integrated) || !ram?.totalGB) return null;
    return JSON.stringify(['pc', ...shared, s.systemType, s.cpu.model, s.gpu.modelId ?? 'integrated',
      s.gpu.vramGB, ...variant, s.storageTotalGB, s.storage?.map(d => JSON.stringify([d.media,d.capacityGB,d.solidState])).sort()]);
  }
  const code = (l.identifiers?.mpn ?? s.mpn)?.toLowerCase();
  const id = code || s.gpu?.modelId || s.cpu?.model;
  if (!id && !(s.category === 'memory' && ram?.type && ram.totalGB && ram.modules && ram.speedMTs && ram.formFactor)) {
    return null;
  }
  return JSON.stringify(['part', ...shared, s.category, s.brand, id, s.gpu?.modelId, s.gpu?.vramGB,
    s.cpu?.model, ...variant, s.storage?.capacityGB, s.storage?.media, s.quantity]);
}

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Value: how this listing's price compares to the cohort of comparable specs. */
function value(listing: Listing, cohort: Cohort): { score: number; deltaPct?: number } {
  const sig = specSignature(listing);
  const bucket = sig ? cohort.prices.get(sig) : undefined;
  if (!bucket || bucket.length < 3) return { score: 0.5 };
  const m = median(bucket);
  if (m <= 0) return { score: 0.5 };
  const amount = comparableAmount(listing, cohort.currency);
  if (amount === undefined) return { score: 0.5 };
  const deltaPct = Math.round(((m - amount) / m) * 100); // positive = cheaper than median
  const score = Math.max(0, Math.min(1, 0.5 + deltaPct / 100));
  return { score, deltaPct };
}

const SORT_WEIGHTS: Record<string, [r: number, v: number, t: number]> = {
  relevance: [0.55, 0.25, 0.2],
  best_value: [0.25, 0.6, 0.15],
  price_asc: [0.3, 0.5, 0.2],
  price_desc: [0.3, 0.5, 0.2],
  delivered_price_asc: [0.3, 0.5, 0.2],
  total_price_asc: [0.3, 0.5, 0.2],
  newest: [0.4, 0.3, 0.3],
  ending_soonest: [0.4, 0.3, 0.3],
  distance: [0.4, 0.3, 0.3],
  discount: [0.3, 0.55, 0.15],
  seller_rating: [0.35, 0.25, 0.4],
};

export function scoreListings(listings: Listing[], query: SearchQuery, cohort: Cohort, fxAsOf?: number | null): void {
  const queryTokens = matchTokens(query.q ?? '');
  const weights = SORT_WEIGHTS[query.sort ?? 'relevance'] ?? SORT_WEIGHTS.relevance!;
  for (const l of listings) {
    const r = relevance(l, queryTokens);
    const t = trust(l);
    const { score: v, deltaPct } = value(l, cohort);
    const composite = weights[0] * r + weights[1] * v + weights[2] * t;
    const basis = query.sort === 'delivered_price_asc' ? 'delivered' : query.sort === 'total_price_asc' ? 'with_shipping' :
      query.sort === 'price_asc' || query.sort === 'price_desc' ? 'item' : undefined;
    const comparison = basis ? comparePrice(l,basis,cohort.currency,query.shipsTo) : undefined;
    l.score = { ...(comparison ? {comparison} : {}), ...(fxAsOf === undefined ? {} : {fxAsOf}), relevance: r, value: v, trust: t, composite, valueDeltaPct: deltaPct };
  }
}

export function sortListings(listings: Listing[], sort: SearchQuery['sort'] = 'relevance', currency = 'USD', destination?:string): Listing[] {
  const arr = [...listings];
  switch (sort) {
    case 'price_asc':
    case 'price_desc':
    case 'delivered_price_asc':
    case 'total_price_asc': {
      const direction = sort === 'price_desc' ? -1 : 1;
      const basis = sort === 'delivered_price_asc' ? 'delivered' : sort === 'total_price_asc' ? 'with_shipping' : 'item';
      const prices = new Map(arr.map(l=>[l,comparePrice(l,basis,currency,destination).amount?.amount] as const));
      return arr.sort((a, b) => {
        const pa = prices.get(a), pb = prices.get(b);
        if (pa === undefined) return pb === undefined ? 0 : 1;
        if (pb === undefined) return -1;
        return direction * (pa - pb);
      });
    }
    case 'newest': return arr.sort((a, b) => (b.postedAt ?? '').localeCompare(a.postedAt ?? ''));
    case 'ending_soonest':
      return arr.sort((a, b) => {
        const first = a.endsAt ?? (a.endsOn && a.endsOn + 'T24');
        const second = b.endsAt ?? (b.endsOn && b.endsOn + 'T24');
        if (!first) return second ? 1 : 0;
        return second ? first.localeCompare(second) : -1;
      });
    case 'distance':
      return arr.sort((a, b) => (a.location?.distanceKm ?? Infinity) - (b.location?.distanceKm ?? Infinity));
    case 'discount': return arr.sort((a, b) => (b.discountPct ?? 0) - (a.discountPct ?? 0));
    case 'seller_rating': return arr.sort((a, b) => (b.seller.rating ?? 0) - (a.seller.rating ?? 0));
    case 'best_value':
      return arr.sort((a, b) => (b.score.valueDeltaPct ?? 0) - (a.score.valueDeltaPct ?? 0) || b.score.composite - a.score.composite);
    case 'relevance':
    default:
      return arr.sort((a, b) => b.score.composite - a.score.composite);
  }
}

export { CONDITION_RANK };
