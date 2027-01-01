import type { DatabaseSync } from 'node:sqlite';
import { assessLifecycle, type FreshnessPolicy, type Money } from '@pc-scout/core';
import { conflicts, identityOf, type Identity, type Snapshot } from '../inventory/identity.js';
import { deliveredCost, precision, type Costs } from './cost.js';
import { distribution, type Sample } from './distribution.js';
import { destinationPattern, maxAgeMs, prices, unknownCosts, type PriceKind, type ValuationInputs } from './inputs.js';

export interface Comparison {
  destination: string;
  currency: string;
  quantity: number;
  from: number;
  through: number;
}

const kinds: PriceKind[] = ['ask', 'buy_now', 'bid', 'sale'];
const limit = 2000;
const market = (s: Snapshot) => [s.region, s.country].find(v => typeof v === 'string' && /^[A-Z]{2}$/.test(v));
const validId = (n: number) => Number.isSafeInteger(n) && n > 0;

function fallback(s: Snapshot, kind: PriceKind, money: Money, query: Comparison): Costs {
  const costs = unknownCosts(query.destination, query.quantity);
  // Listing shipping is indicative for a single pack in its own market only.
  if (kind !== 'sale' && query.quantity === 1 && market(s) === query.destination) {
    const value = s.shipping === 'free' ? 0 :
      s.shipping === 'known' && s.shippingCost?.currency === money.currency ? s.shippingCost.amount : null;
    if (value !== null) costs.shipping = { min: value, max: value };
  }
  return costs;
}

export interface Point {
  id: string;
  offerId: number;
  observationId: number;
  decisionId: number;
  run: string;
  provider: string;
  kind: PriceKind;
  at: number;
  original: Money;
  charges: Costs;
  chargeSource: string | null;
  saleSource: string | null;
  conversion: ReturnType<typeof deliveredCost>;
  ineligible: string | null;
}

/** Reads a single SQLite snapshot. A newer, incomplete observation cannot
 * restore a previous quote's eligibility for cheapest delivered offer. */
export function report(db: DatabaseSync, inputs: ValuationInputs, policy: FreshnessPolicy, offerId: number, q: Comparison) {
  const places = precision(q.currency);
  if (!validId(offerId) || places === null || !destinationPattern.test(q.destination) || !validId(q.quantity) ||
      q.quantity > 1000 || !Number.isSafeInteger(q.from) || !Number.isSafeInteger(q.through) ||
      q.from < 0 || q.from > q.through || q.through > 8640000000000000) throw new RangeError('Invalid comparison');
  db.exec('BEGIN');
  try {
    const latest = `(SELECT h.id FROM observations h WHERE h.offer_id=o.id AND h.observed_ms<=?
      ORDER BY h.observed_ms DESC, h.id DESC LIMIT 1)`;
    const anchor = db.prepare(`
      SELECT s.snapshot, d.product_id, p.identity FROM offers o JOIN observations s ON s.id=${latest}
      LEFT JOIN product_decisions d ON d.offer_id=o.id AND d.active=1 LEFT JOIN products p ON p.id=d.product_id
      WHERE o.id=?
    `).get(q.through, offerId);
    if (!anchor) return null;
    const selected = JSON.parse(String(anchor.snapshot)) as Snapshot;
    if (!selected?.price || !selected.specs || !Array.isArray(selected.flags) || typeof selected.title !== 'string') {
      return null;
    }
    const region = market(selected);
    const condition = selected.condition;
    const identity: Identity | null = anchor.identity ? JSON.parse(String(anchor.identity)) : null;
    const productId = anchor.product_id == null ? null : Number(anchor.product_id);
    const unavailable = !identity ? 'No confirmed catalog match' : !region ? 'Unknown market' :
      !condition ? 'Unknown condition' : conflicts(identity, identityOf(selected)) ? 'Conflicting variant' : null;
    const scope = { productId, region, condition, variant: identity?.variant, offerId };
    const audit = { version: 1, ...q, places, maxAgeMs, scope, freshnessMinutes: Object.fromEntries(policy) };
    const excluded: Record<string, number> = {};
    function exclude(reason: string) { excluded[reason] = (excluded[reason] ?? 0) + 1; }

    // Separate indexed paths let a sale fall inside the window even if its
    // supporting observation predates it. Limit before parsing any snapshots.
    const read = (sale: boolean) => db.prepare(`
      SELECT o.id AS offer, o.provider, ${latest} AS latest, s.id, s.observed_ms, s.run_id, s.snapshot,
        s.amount, s.currency, d.id AS decision, d.evidence, r.started_ms, r.finished_ms,
        r.outcome, p.state, a.requests, a.cache_hits, a.unreconciled, a.layout_errors,
        v.sold_ms, v.amount AS paid, v.currency AS paid_currency, v.source AS receipt
      FROM product_decisions d JOIN offers o ON o.id=d.offer_id
      ${sale ? 'JOIN valuation_sales_v1 v ON v.offer_id=o.id JOIN observations s ON s.id=v.observation_id'
        : 'JOIN observations s ON s.offer_id=o.id LEFT JOIN valuation_sales_v1 v ON v.offer_id=o.id'}
      JOIN runs r ON r.id=s.run_id
      LEFT JOIN provider_runs p ON p.run_id=s.run_id AND p.provider=o.provider
      LEFT JOIN provider_quality a ON a.run_id=s.run_id AND a.provider=o.provider
      WHERE d.active=1 AND ${unavailable ? 'd.offer_id' : 'd.product_id'}=?
        AND ${sale ? 'v.sold_ms' : 's.observed_ms'} BETWEEN ? AND ?
      LIMIT ?
    `).all(q.through, unavailable ? offerId : productId, q.from, q.through, limit + 1);

    const observations = read(false);
    const sales = read(true);
    const overflow = observations.length + sales.length > limit;
    const points: Point[] = [];
    function append(row: (typeof observations)[number], sale: boolean) {
      const s = JSON.parse(String(row.snapshot)) as Snapshot;
      const id = Number(row.id);
      const observedMs = Number(row.observed_ms);
      const at = sale ? Number(row.sold_ms) : observedMs;
      if (!s?.price || !s.specs || !Array.isArray(s.flags) || typeof s.title !== 'string' ||
          s.price.amount !== row.amount || s.price.currency !== row.currency) return exclude('corrupt observation');
      if (!unavailable) {
        if (market(s) !== region) return exclude('different market');
        if (s.condition !== condition) return exclude('different condition');
        // Re-evaluate every historical snapshot. Never project today's link
        // back onto an older SKU, mixed lot or incompatible pack.
        const historical = identityOf(s);
        const decision = JSON.parse(String(row.evidence)) as { identity: Identity };
        if (historical.problem === 'mixed_offer' || conflicts(identity!, historical) ||
            JSON.stringify(historical) !== JSON.stringify(decision.identity)) return exclude('different identity');
      }
      const lifecycle = assessLifecycle(s, {
        observedMs, startedMs: Number(row.started_ms), finishedMs: Number(row.finished_ms),
        completed: row.state === 'done' && row.outcome === 'completed',
        requests: row.requests == null ? null : Number(row.requests),
        cacheHits: row.cache_hits == null ? null : Number(row.cache_hits),
        inconsistent: Boolean(row.unreconciled || row.layout_errors),
      }, q.through, policy);
      const values: Partial<Record<PriceKind, Money>> = sale ? { sale: { amount: Number(row.paid), currency: String(row.paid_currency) } } : prices(s);
      if (!Object.keys(values).length) return exclude('no priced offer or bid');
      for (const [key, original] of Object.entries(values)) {
        const kind = key as PriceKind;
        if (!original || typeof original.currency !== 'string' || typeof original.amount !== 'number') {
          exclude('corrupt price'); continue;
        }
        const quote = inputs.quote(id, kind, q.destination, q.quantity);
        const charges = quote ?? fallback(s, kind, original, q);
        if (quote && quote.currency !== original.currency) { exclude('charge currency mismatch'); continue; }
        const fx = inputs.rate(original.currency, q.currency, at);
        const conversion = deliveredCost(original.amount, original.currency, charges, q.currency, at, fx, maxAgeMs);
        const issue = s.shipping === 'pickup' ? 'pickup-only' :
          kind === 'sale' ? (q.quantity > 1 ? 'single-sale-only' : null) :
          (s.quantity ?? 1) < q.quantity ? 'insufficient-stock' :
          s.availability === 'unavailable' || s.availability === 'removed' ? 'unavailable' :
          kind === 'buy_now' && (!s.endsAt || !(Date.parse(s.endsAt) > at)) ? 'unverified-auction-deadline' : null;
        if (issue) {
          conversion.reasons.push(issue);
          if (conversion.status !== 'invalid') conversion.status = 'incomplete';
          conversion.totalMinor = conversion.minMinor = conversion.maxMinor = null;
        }
        const ineligible = unavailable ?? (kind === 'sale' || kind === 'bid' ? 'historical only' :
          row.latest !== row.id ? 'superseded' :
          row.sold_ms != null && Number(row.sold_ms) <= q.through ? 'verified sale recorded' :
          lifecycle.state !== 'verified_active' ? lifecycle.state :
          issue ?? (conversion.status !== 'complete' ? conversion.status : null));
        points.push({
          id: String(id).padStart(16, '0') + '-' + kind, observationId: id, decisionId: Number(row.decision),
          offerId: Number(row.offer), provider: String(row.provider), run: String(row.run_id), at, kind,
          original, charges, chargeSource: quote?.source ?? null, saleSource: sale ? String(row.receipt) : null,
          conversion, ineligible,
        });
      }
    }
    if (!overflow) {
      for (const row of observations) append(row, false);
      for (const row of sales) append(row, true);
    }
    points.sort((a, b) => b.at - a.at || b.observationId - a.observationId);
    const blocked = overflow ? 'Over 2,000 events. Choose a shorter window.' : unavailable;
    const groups = kinds.map(kind => {
      const rows = blocked ? [] : points.filter(p => p.kind === kind);
      const item: Sample[] = [], delivered: Sample[] = [];
      const missing: Record<string, number> = {};
      for (const p of rows) {
        const sample = { id: p.id, offerId: String(p.offerId), observedAt: p.at };
        const cost = p.conversion;
        if (cost.itemMinor !== null) item.push({ ...sample, amountMinor: cost.itemMinor });
        if (cost.totalMinor !== null) delivered.push({ ...sample, amountMinor: cost.totalMinor });
        for (const reason of cost.reasons) missing[reason] = (missing[reason] ?? 0) + 1;
      }
      const summarize = (samples: Sample[]) => {
        const stats = distribution(samples, q.from, q.through);
        const omitted = rows.length - samples.length;
        if (omitted && stats.count) {
          stats.factors.push(omitted + ' price observations lack comparable amounts');
          if (omitted > samples.length) stats.confidence = 'low';
        }
        return { ...stats, omitted };
      };
      return { kind, observations: rows.length, missing, item: summarize(item), delivered: summarize(delivered) };
    });
    const flagged = new Set(groups.flatMap(g => [...g.item.outlierIds, ...g.delivered.outlierIds]));
    for (const p of points) if (!p.ineligible && flagged.has(p.id)) p.ineligible = 'statistical outlier';
    const cheapest = points.filter(p => !p.ineligible).sort((a, b) =>
      a.conversion.totalMinor! - b.conversion.totalMinor! || a.offerId - b.offerId)[0] ?? null;
    return { audit, blocked, excluded, groups, cheapest, points };
  } finally {
    db.exec('ROLLBACK');
  }
}
