import type { OfferLifecycle } from '@pc-scout/core';
import type { Snapshot } from '../inventory/identity.js';

export interface AlertRule {
  enabled: boolean;
  newOffers: boolean;
  restocks: boolean;
  dropPercent: number | null;
  target: number | null;
  deadlineMinutes: number | null;
  cooldownMinutes: number;
  quietStart: number | null;
  quietEnd: number | null;
}

export const defaultRule: AlertRule = {
  enabled: false, newOffers: true, restocks: true, dropPercent: 5, target: null,
  deadlineMinutes: 60, cooldownMinutes: 60, quietStart: null, quietEnd: null,
};

export function isRule(value: unknown): value is AlertRule {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const rule = value as AlertRule;
  const minutes = (n: number | null, min = 0, max = 10080) =>
    n !== null && Number.isInteger(n) && n >= min && n <= max;
  return Object.keys(rule).every(k => Object.hasOwn(defaultRule, k)) &&
    typeof rule.enabled === 'boolean' && typeof rule.newOffers === 'boolean' && typeof rule.restocks === 'boolean' &&
    (rule.dropPercent === null || minutes(rule.dropPercent, 0, 99)) &&
    (rule.target === null || (Number.isFinite(rule.target) && rule.target > 0 && rule.target <= 1e9)) &&
    (rule.deadlineMinutes === null || minutes(rule.deadlineMinutes, 1)) &&
    minutes(rule.cooldownMinutes) &&
    ((rule.quietStart === null && rule.quietEnd === null) ||
      (minutes(rule.quietStart, 0, 1439) && minutes(rule.quietEnd, 0, 1439) && rule.quietStart !== rule.quietEnd)) &&
    (!rule.enabled || rule.newOffers || rule.restocks || rule.dropPercent !== null ||
      rule.target !== null || rule.deadlineMinutes !== null);
}

/** UTC avoids a missing or repeated civil hour when clocks change. */
export function deliveryTime(at: number, rule: AlertRule) {
  const { quietStart: from, quietEnd: until } = rule;
  if (from === null || until === null) return at;
  const minute = Math.floor(at / 60_000);
  const utc = minute % 1440;
  const quiet = from < until ? utc >= from && utc < until : utc >= from || utc < until;
  return quiet ? (minute + (until - utc + 1440) % 1440) * 60_000 : at;
}

export type EventKind = 'new' | 'restock' | 'target' | 'drop' | 'deadline';
export interface Change {
  kind: EventKind;
  amount: number;
  currency: string;
  prior?: number;
  basis: 'bid' | 'auction' | 'item' | 'shipped';
  deadline?: number;
  due: number;
}

export interface Sample {
  data: Snapshot;
  lifecycle: OfferLifecycle;
  time: number;
  matched: boolean;
}

function comparable(a: Snapshot, b: Snapshot) {
  // Provider and external listing ID are already scoped by the offer key.
  // A relist, selected variant, revised terms or changed currency starts a new series.
  const identity = (s: Snapshot) => JSON.stringify([
    s.kind, s.category, s.title, s.url, s.condition, s.listingType, s.identifiers,
    s.region, s.country, s.postedAt, s.price.currency, s.isLot, s.lotSize,
    s.buyerPremium, s.buyerPremiumPercent, s.pickupTerms, s.warrantyTerms, s.damageNotes,
  ]);
  return identity(a) === identity(b);
}

export function trustworthy(sample: Sample) {
  return ['verified_active', 'unavailable', 'removed'].includes(sample.lifecycle.state)
    || sample.lifecycle.evidence === 'missing_signal';
}

/** At most one price/stock change and one independent closing reminder per offer.
 * An auction amount is never a sale price or an item-price drop. */
export function detect(rule: AlertRule, current: Sample, prior: Sample | undefined,
  previouslyMatched: boolean, shipped: boolean, currency: string, now: number): Change[] {
  if (!rule.enabled || !current.matched || !trustworthy(current) ||
    ['removed', 'unavailable'].includes(current.lifecycle.state) || current.time > now ||
    (prior && current.time <= prior.time)) return [];
  const s = current.data;
  const auction = s.listingType === 'auction';
  const end = s.endsAt ? Date.parse(s.endsAt) : undefined;
  if (end !== undefined && (!Number.isFinite(end) || end <= now)) return [];
  const same = prior && comparable(s, prior.data);
  const returning = prior && same && ['removed', 'unavailable'].includes(prior.lifecycle.state);
  const first = !previouslyMatched || (prior && !same);
  const price = auction ? s.currentBid ?? s.price : shipped ? s.delivered : s.price;
  const previous = prior && same && !returning && !auction ? shipped ? prior.data.delivered : prior.data.price : undefined;
  const common = {
    amount: price?.amount ?? s.price.amount,
    currency: price?.currency ?? s.price.currency,
    basis: (auction ? s.currentBid ? 'bid' : 'auction' : shipped && price ? 'shipped' : 'item') as Change['basis'],
  };
  const changes: Change[] = [];
  let kind: EventKind | undefined;
  // Whole lots, bidding and incompletely priced fees are excluded from cost signals.
  const canCompare = price && !auction && !s.isLot && !s.buyerPremium && !s.buyerPremiumPercent &&
    s.listingType !== 'wanted' && !s.flags.includes('bundle') && price.currency === currency;
  if (rule.restocks && returning && current.lifecycle.state === 'verified_active') kind = 'restock';
  else if (rule.target !== null && canCompare && price && price.amount <= rule.target &&
    (first || (previous && previous.amount > rule.target))) kind = 'target';
  else if (rule.dropPercent !== null && canCompare && price && previous && previous.currency === price.currency &&
    price.amount < previous.amount &&
    (previous.amount - price.amount) * 100 >= previous.amount * rule.dropPercent - 1e-8) kind = 'drop';
  else if (rule.newOffers && first) kind = 'new';
  if (kind) changes.push({ kind, ...common, prior: previous?.amount, due: deliveryTime(now, rule) });
  if (auction && end && rule.deadlineMinutes !== null) {
    const due = deliveryTime(Math.max(now, end - rule.deadlineMinutes * 60_000), rule);
    if (due < end) changes.push({ kind: 'deadline', ...common, deadline: end, due });
  }
  return changes;
}
