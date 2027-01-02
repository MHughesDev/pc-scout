import type { Money } from '@pc-scout/core';

export const labels = { ask: 'Asking prices', buy_now: 'Buy now', bid: 'Current bids', sale: 'Documented sales',
  procurement: 'Procurement awards', estimate: 'Estimates' };
interface Stats {
  count: number;
  median: number | null;
  p10: number | null;
  p90: number | null;
  confidence: string;
  factors: string[];
  composition?: { paired: number; pairedChangePercent: number | null; sellers: number; unknownSellers: number;
    entered: number; exited: number; possibleMirrorOffers: number };
  forecast?: { training: number; targets: number; meanAbsoluteErrorMinor: number | null;
    interval: { inside: number } | null };
  medianIncludingOutliers?: number | null;
  omitted: number;
  excluded: { outliers: number; duplicates: number };
  depreciation: { earlierCount: number; laterCount: number; changePercent: number | null };
}
interface Conversion {
  status: 'complete' | 'incomplete' | 'invalid';
  reasons: string[];
  totalMinor: number | null;
  minMinor: number | null;
  maxMinor: number | null;
  fx: { rate: string; asOf: number; source: string;
    reference?: { day: string; availableMs: number; edition: string; original: string; quote: string; inverse: boolean } } | null;
}
export interface PricePoint {
  possibleMirror?: boolean;
  id: string;
  provider: string;
  observationId: number;
  offerId: number;
  original: Money;
  at: number;
  kind: keyof typeof labels;
  charges: {
    revision?: { terms: string; effectiveMs: number; expiresMs: number; taxBase: string[]; taxMax: number | null };
    shipping: { min: number; max: number } | null; premium?: number | null; fees: number | null; duty: number | null; tax: number | null };
  conversion: Conversion;
  ineligible: string | null;
  chargeSource: string | null;
  saleSource: string | null;
  referenceSource: string | null;
  settlement: { kind: string; settledMs: number; paidMinor: number; destination: string; places: number } | null;
  advertisedPremium: Money | null;
  advertisedPremiumPercent: number | null;
  outliers: string[];
}
export interface ValuationReport {
  offset?: number;
  nextCursor?: string | null;
  previousCursor?: string | null;
  evidenceCount?: number;
  events?: number;
  audit: {
    from: number; through: number; currency: string; places: number; destination: string; quantity: number;
    scope: { productId: number | null; region?: string; condition?: string };
  };
  blocked: string | null;
  cheapest: PricePoint | null;
  excluded: Record<string, number>;
  groups: { kind: keyof typeof labels; item: Stats; delivered: Stats; observations: number }[];
  points: PricePoint[];
}

export function formattedMinor(value: number | null, places: number) {
  if (value === null) return '—';
  const digits = String(Math.abs(value)).padStart(places + 1, '0');
  const whole = places ? digits.slice(0, -places) : digits;
  const fraction = places ? '.' + digits.slice(-places) : '';
  return (value < 0 ? '−' : '') + Number(whole).toLocaleString('en-US') + fraction;
}

export function totalLabel(cost: Conversion, places: number) {
  const fmt = (amount: number) => formattedMinor(amount, places);
  if (cost.status === 'invalid') return 'Invalid';
  if (cost.status === 'complete' && cost.totalMinor !== null) return fmt(cost.totalMinor);
  if (cost.minMinor === null) return 'Incomplete';
  if (cost.maxMinor === null) return 'Incomplete · ≥ ' + fmt(cost.minMinor);
  return 'Estimate · ' + fmt(cost.minMinor) + '–' + fmt(cost.maxMinor);
}

export function comparisonUrl(id: number, currency: string, destination: string, quantity: number, days: number, through: number) {
  const params = new URLSearchParams({
    currency, destination, quantity: String(quantity), from: String(Math.max(0, through - days * 86400000 + 1)),
    through: String(through),
  });
  return '/api/inventory/' + id + '/valuation?' + params;
}
