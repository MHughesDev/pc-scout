import { unavailableOffer } from '@pc-scout/core';
import type { DatabaseSync } from 'node:sqlite';
import { conflicts, identityOf, type Identity, type Snapshot } from '../inventory/identity.js';
import { deliveredCost, precision } from '../valuation/cost.js';
import { destinationPattern, maxAgeMs, unknownCosts, type ValuationInputs } from '../valuation/inputs.js';
import { matchesSubject, type Benchmark } from './library.js';

export interface Request {
  workload: string;
  currency: string;
  basis: 'item' | 'delivered';
  destination: string;
  days: number;
}

export function validRequest(q: Request) {
  return typeof q.workload === 'string' && q.workload.trim() !== '' && q.workload.length <= 100 &&
    precision(q.currency) !== null && typeof q.destination === 'string' && destinationPattern.test(q.destination) &&
    (q.basis === 'item' || q.basis === 'delivered') && [1, 7, 30, 90, 365].includes(q.days);
}

// Never publish a ranking from an arbitrary partial result page.
const cap = 500;
export function compareBenchmarks(db: DatabaseSync, inputs: ValuationInputs, q: Request, now: number) {
  if (!validRequest(q) || !Number.isSafeInteger(now) || now < 0) throw new RangeError('Invalid benchmark query');
  const from = now - q.days * 86_400_000;
  const places = precision(q.currency)!;
  const excluded: Record<string, number> = {};
  function omit(reason: string): null {
    excluded[reason] = (excluded[reason] ?? 0) + 1;
    return null;
  }

  db.exec('BEGIN');
  try {
    // Only current catalog membership and the latest price per seller. A
    // removed, stale or unusable price must never revive an older bargain.
    const candidates = db.prepare(`
      SELECT b.payload, p.identity, d.id AS decision, d.evidence, o.id AS offer, o.provider,
             s.id AS observation, s.observed_ms, s.snapshot, s.currency, s.amount, v.sold_ms
        FROM benchmarks_v1 b JOIN products p ON p.id=b.product_id
        LEFT JOIN product_decisions d ON d.product_id=p.id AND d.active=1
        LEFT JOIN offers o ON o.id=d.offer_id
        LEFT JOIN observations s ON s.id=o.latest
        LEFT JOIN valuation_sales_v1 v ON v.offer_id=o.id
       WHERE b.workload=? LIMIT ?
    `).all(q.workload, cap + 1);
    const overflow = candidates.length > cap;
    const convert = (row: (typeof candidates)[number]) => {
      if (row.observation == null || !row.snapshot) return omit('No linked price');
      const observedMs = Number(row.observed_ms);
      if (observedMs < from || observedMs > now) return omit('Outside price window');
      const sample = JSON.parse(String(row.payload)) as Benchmark;
      if (sample.testedMs > now) return omit('Future test');
      const s = JSON.parse(String(row.snapshot)) as Snapshot;
      if (!s?.price || s.price.amount !== row.amount || s.price.currency !== row.currency ||
          !s.specs || !Array.isArray(s.flags) || typeof s.title !== 'string') return omit('Invalid observation');
      const subject = JSON.parse(String(row.identity)) as Identity;
      const current = identityOf(s);
      const decision = JSON.parse(String(row.evidence)) as { identity: Identity };
      if (!matchesSubject(subject, sample) || !matchesSubject(current, sample) || conflicts(subject, current) ||
          JSON.stringify(current) !== JSON.stringify(decision.identity)) return omit('Unconfirmed variant');
      if (s.listingType !== 'fixed' || s.shipping === 'pickup' || s.isLot || s.lotSize && s.lotSize !== 1 ||
          s.buyerPremium || s.buyerPremiumPercent || s.damageNotes) return omit('Ineligible offer terms');
      if (row.sold_ms != null || unavailableOffer(s) ||
          (s.quantity ?? 1) < 1 || s.endsAt && !(Date.parse(s.endsAt) > now)) return omit('Sold, ended or unavailable');
      const market = [s.region, s.country].find(v => v && /^[A-Z]{2}$/.test(v));
      if (!market || !s.condition) return omit('Unknown market or condition');

      const observationId = Number(row.observation);
      const quote = q.basis === 'delivered' ? inputs.quote(observationId, 'ask', q.destination, 1, now) : null;
      if (quote && quote.currency !== s.price.currency) return omit('Charge currency mismatch');
      const fx = inputs.rate(s.price.currency, q.currency, observedMs);
      const cost = deliveredCost(s.price.amount, s.price.currency, quote ?? unknownCosts(q.destination, 1),
        q.currency, observedMs, fx, maxAgeMs);
      if (cost.itemMinor === null) return omit(cost.reasons[0] ?? 'Invalid price');
      const amount = q.basis === 'item' ? cost.itemMinor : cost.totalMinor;
      if (!amount) return omit('Missing exact delivered quote');
      const price = amount / 10 ** places;
      const performance = sample.direction === 'higher' ? sample.score : 1 / sample.score;
      const perCost = performance / price;
      if (!Number.isFinite(perCost) || perCost <= 0) return omit('Invalid performance');
      // A sample count describes repeatability only. Never infer population accuracy.
      const confidence = sample.evidence === 'estimated' ? 'estimate only' :
        sample.samples >= 5 ? 'moderate' : 'low';
      return {
        sample, confidence, perCost, price, title: s.title, category: current.variant.type!,
        region: market, condition: s.condition, observationId, offerId: Number(row.offer),
        provider: String(row.provider), decisionId: Number(row.decision), observedMs, url: s.url,
        native: s.price, fx: cost.fx, quote,
      };
    };

    type Result = NonNullable<ReturnType<typeof convert>>;
    const groups = new Map<string, Result[]>();
    if (!overflow) for (const row of candidates) {
      const item = convert(row);
      if (!item) continue;
      const s = item.sample;
      const key = JSON.stringify([s.workload, s.version, s.profile, s.unit, s.direction,
        s.kind, item.category, item.region, item.condition, s.evidence]);
      const peers = groups.get(key);
      if (peers) peers.push(item);
      else groups.set(key, [item]);
    }
    for (const peers of groups.values()) peers.sort((a, b) =>
      b.perCost - a.perCost || a.observationId - b.observationId || a.sample.source.localeCompare(b.sample.source)
      || a.sample.sampleId.localeCompare(b.sample.sampleId));
    return {
      query: q, asOfMs: now, from, excluded, overflow, cap,
      groups: Array.from(groups, ([key, items]) => ({ key, items })).sort((a, b) => a.key.localeCompare(b.key)),
    };
  } finally { db.exec('ROLLBACK'); }
}
