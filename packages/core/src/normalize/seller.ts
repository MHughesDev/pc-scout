import type { Seller, SellerType } from '../types/listing.js';

/**
 * Seller ratings arrive as percentages (eBay 99.3%), 5-star scales (Mercari
 * 4.8), 10-point scales, and raw counts. Normalize everything to 0..1 so a
 * single "min seller rating" slider works across every provider.
 */
export function normalizeRating(value: number | string | null | undefined, scale?: 'percent' | 'five' | 'ten' | 'unit'): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value).replace('%', ''));
  if (!Number.isFinite(n)) return undefined;
  const inferred = scale ?? (n > 10 ? 'percent' : n > 5 ? 'ten' : n > 1 ? 'five' : 'unit');
  switch (inferred) {
    case 'percent': return clamp01(n / 100);
    case 'ten': return clamp01(n / 10);
    case 'five': return clamp01(n / 5);
    default: return clamp01(n);
  }
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

const BUSINESS_HINTS = /\b(ltd|llc|inc\.?|gmbh|bv|srl|s\.?a\.?|pty|corp|company|store|shop|trading|tech|electronics|computers?|it\s*services|recycling|refurb)\b/i;
const REFURBISHER_HINTS = /\b(refurb|renew|recommerce|backmarket|recycl|itad|reman)\b/i;
const CHARITY_HINTS = /\b(goodwill|salvation\s*army|charity|oxfam|habitat)\b/i;
const GOV_HINTS = /\b(gov|county|city\s*of|state\s*of|university|school\s*district|surplus)\b/i;

export function inferSellerType(name: string | undefined, hint?: SellerType): SellerType {
  if (hint && hint !== 'unknown') return hint;
  if (!name) return 'unknown';
  if (CHARITY_HINTS.test(name)) return 'charity';
  if (GOV_HINTS.test(name)) return 'government';
  if (REFURBISHER_HINTS.test(name)) return 'refurbisher';
  if (BUSINESS_HINTS.test(name)) return 'business';
  return 'private';
}

export function normalizeSeller(input: Partial<Seller> & { ratingRaw?: number | string; ratingScale?: 'percent' | 'five' | 'ten' | 'unit' }): Seller {
  const rating = input.rating ?? normalizeRating(input.ratingRaw, input.ratingScale);
  return {
    name: input.name?.trim() || undefined,
    url: input.url,
    type: inferSellerType(input.name, input.type),
    rating,
    ratingCount: input.ratingCount,
    topRated: input.topRated ?? (rating !== undefined && rating >= 0.98 && (input.ratingCount ?? 0) >= 100),
    memberSince: input.memberSince,
  };
}
