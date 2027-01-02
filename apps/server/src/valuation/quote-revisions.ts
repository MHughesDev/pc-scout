import { destinationPattern } from './proof.js';
import { precision } from './cost.js';

type Charge = 'item' | 'shipping' | 'premium' | 'fees' | 'duty';
type Range = { min: number; max: number };
type Tier = { fromMinor: number; bps: number };
type Premium = { fixedMinor: number; tiers: Tier[]; minMinor?: number; capMinor?: number };
type Freight = { totalMinor: Range; freeFromMinor?: number };
type Tax = { base: Charge[]; bps: number };

/** One native quote for the complete order. Every component is disjoint.
 * A range or missing charge can never prove a delivered winner. */
export interface Revision {
  observationId: number;
  offerId: number;
  kind: 'ask' | 'buy_now' | 'bid';
  currency: string;
  quantity: number;
  destination: string;
  source: string;
  replaces: string | null;
  recordedMs: number;
  effectiveMs: number;
  expiresMs: number;
  terms: 'confirmed' | 'estimate' | 'pickup' | 'excluded';
  freight: Freight | null;
  feesMinor: number | null;
  dutyMinor: number | null;
  premium: Premium | null;
  tax: Tax | null;
}

function requireTerm(ok: unknown): asserts ok {
  if (!ok) throw RangeError('Invalid quote revision');
}
const valid = (n: number) => Number.isSafeInteger(n) && n >= 0;
const token = (s: string) => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9.:-]{0,95}$/.test(s);
const keys = (row: object, fields: string) => row && !Array.isArray(row) &&
  Object.keys(row).every(k => fields.split(' ').includes(k));

export function validateRevision(r: Revision, now: number) {
  requireTerm(keys(r, 'observationId offerId kind currency quantity destination source replaces recordedMs effectiveMs expiresMs ' +
    'terms freight feesMinor dutyMinor premium tax'));
  requireTerm(valid(r.observationId) && r.observationId > 0 && valid(r.offerId) && r.offerId > 0 &&
    valid(r.quantity) && r.quantity > 0 && r.quantity <= 1000 && precision(r.currency) !== null &&
    ['ask', 'buy_now', 'bid'].includes(r.kind) && typeof r.destination === 'string' && destinationPattern.test(r.destination) &&
    token(r.source) && (r.replaces === null || token(r.replaces)) && r.replaces !== r.source &&
    valid(r.recordedMs) && r.recordedMs <= now && valid(r.effectiveMs) && valid(r.expiresMs) &&
    r.effectiveMs < r.expiresMs && r.expiresMs <= 8640000000000000 &&
    ['confirmed', 'estimate', 'pickup', 'excluded'].includes(r.terms) &&
    (r.feesMinor === null || valid(r.feesMinor)) && (r.dutyMinor === null || valid(r.dutyMinor)));
  const { freight, premium, tax } = r;
  if (freight !== null) {
    requireTerm(keys(freight, 'totalMinor freeFromMinor') && keys(freight.totalMinor, 'min max') &&
      valid(freight.totalMinor.min) && valid(freight.totalMinor.max) && freight.totalMinor.max >= freight.totalMinor.min &&
      (freight.freeFromMinor === undefined || valid(freight.freeFromMinor)));
  }
  if (premium !== null) {
    requireTerm(keys(premium, 'fixedMinor tiers minMinor capMinor') && valid(premium.fixedMinor) &&
      (premium.minMinor === undefined || valid(premium.minMinor)) &&
      (premium.capMinor === undefined || valid(premium.capMinor) && premium.capMinor >= (premium.minMinor ?? 0)) &&
      Array.isArray(premium.tiers) && premium.tiers.length > 0 && premium.tiers.length <= 32 &&
      premium.tiers.every((tier, i) => keys(tier, 'fromMinor bps') && valid(tier.bps) && valid(tier.fromMinor) &&
        (i === 0 ? tier.fromMinor === 0 : tier.fromMinor > premium.tiers[i - 1]!.fromMinor)));
  }
  if (tax !== null) {
    requireTerm(keys(tax, 'base bps') && valid(tax.bps) && Array.isArray(tax.base) && tax.base.length &&
      new Set(tax.base).size === tax.base.length &&
      tax.base.every(k => ['item', 'shipping', 'premium', 'fees', 'duty'].includes(k)));
  }
}

export function selectRevision(rows: Revision[], through: number) {
  const row = rows.findLast(r => r.recordedMs <= through && r.effectiveMs <= through);
  if (!row) return null;
  return { row, status: through >= row.expiresMs ? 'expired' as const : row.terms };
}
