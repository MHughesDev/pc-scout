import type { Listing, SearchQuery } from '../types/index.js';
import { convert } from '../normalize/money.js';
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
  /** spec signature -> sorted USD total prices, for median/percentile lookup. */
  prices: Map<string, number[]>;
}

export function buildCohort(listings: Listing[]): Cohort {
  const map = new Map<string, number[]>();
  for (const l of listings) {
    const sig = specSignature(l);
    if (!sig) continue;
    const usd = convert(l.totalPrice ?? l.price, 'USD').amount;
    (map.get(sig) ?? map.set(sig, []).get(sig)!).push(usd);
  }
  for (const arr of map.values()) arr.sort((a, b) => a - b);
  return { prices: map };
}

export function specSignature(l: Listing): string | null {
  if (l.kind === 'pc' && l.specs.kind === 'pc') {
    const { cpu, gpu, memory } = l.specs;
    if (!gpu?.modelId && !cpu?.model) return null;
    const ramBucket = memory?.totalGB ? Math.round(memory.totalGB / 8) * 8 : 'any';
    return `pc:${cpu?.model ?? 'any'}:${gpu?.modelId ?? 'any'}:${ramBucket}`;
  }
  if (l.kind === 'part' && l.specs.kind === 'part') {
    if (l.specs.mpn) return `part:mpn:${l.specs.mpn.toLowerCase()}`;
    if (l.specs.gpu?.modelId) return `part:gpu:${l.specs.gpu.modelId}`;
    if (l.specs.cpu?.model) return `part:cpu:${l.specs.cpu.model}`;
    return null;
  }
  return null;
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
  const usd = convert(listing.totalPrice ?? listing.price, 'USD').amount;
  const deltaPct = Math.round(((m - usd) / m) * 100); // positive = cheaper than median
  const score = Math.max(0, Math.min(1, 0.5 + deltaPct / 100));
  return { score, deltaPct };
}

const SORT_WEIGHTS: Record<string, [r: number, v: number, t: number]> = {
  relevance: [0.55, 0.25, 0.2],
  best_value: [0.25, 0.6, 0.15],
  price_asc: [0.3, 0.5, 0.2],
  price_desc: [0.3, 0.5, 0.2],
  total_price_asc: [0.3, 0.5, 0.2],
  newest: [0.4, 0.3, 0.3],
  ending_soonest: [0.4, 0.3, 0.3],
  distance: [0.4, 0.3, 0.3],
  discount: [0.3, 0.55, 0.15],
  seller_rating: [0.35, 0.25, 0.4],
};

export function scoreListings(listings: Listing[], query: SearchQuery, cohort: Cohort): void {
  const queryTokens = matchTokens(query.q ?? '');
  const weights = SORT_WEIGHTS[query.sort ?? 'relevance'] ?? SORT_WEIGHTS.relevance!;
  for (const l of listings) {
    const r = relevance(l, queryTokens);
    const t = trust(l);
    const { score: v, deltaPct } = value(l, cohort);
    const composite = weights[0] * r + weights[1] * v + weights[2] * t;
    l.score = { relevance: r, value: v, trust: t, composite, valueDeltaPct: deltaPct };
  }
}

export function sortListings(listings: Listing[], sort: SearchQuery['sort'] = 'relevance'): Listing[] {
  const usd = (l: Listing) => convert(l.totalPrice ?? l.price, 'USD').amount;
  const arr = [...listings];
  switch (sort) {
    case 'price_asc': return arr.sort((a, b) => usd(a) - usd(b));
    case 'price_desc': return arr.sort((a, b) => usd(b) - usd(a));
    case 'total_price_asc': return arr.sort((a, b) => usd(a) - usd(b));
    case 'newest': return arr.sort((a, b) => (b.postedAt ?? '').localeCompare(a.postedAt ?? ''));
    case 'ending_soonest':
      return arr.sort((a, b) => {
        if (!a.endsAt && !b.endsAt) return 0;
        if (!a.endsAt) return 1;
        if (!b.endsAt) return -1;
        return a.endsAt.localeCompare(b.endsAt);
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
