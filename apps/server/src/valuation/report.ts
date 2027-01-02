import { installed as hasStatements } from './statements.js';
import { readEvidence, storedLifecycle } from '../inventory/freshness.js';
import type { DatabaseSync } from 'node:sqlite';
import { type FreshnessPolicy, type Money } from '@pc-scout/core';
import { conflicts, identityOf, type Identity, type Snapshot } from '../inventory/identity.js';
import { deliveredCost, precision, type Costs } from './cost.js';
import { reconciles, type Settlement } from './proof.js';
import { distribution, type Sample } from './distribution.js';
import { bundledRate } from './historical-fx/comparison.js';
import { destinationPattern, maxAgeMs, prices, unknownCosts, type PriceKind, type ValuationInputs } from './inputs.js';

export interface Comparison {
  destination: string;
  currency: string;
  quantity: number;
  from: number;
  through: number;
}

const kinds: PriceKind[] = ['ask', 'buy_now', 'bid', 'sale', 'procurement', 'estimate'];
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
  possibleMirror: boolean;
  run: string;
  provider: string;
  kind: PriceKind;
  at: number;
  original: Money;
  charges: Costs;
  chargeSource: string | null;
  saleSource: string | null;
  settlement: Pick<Settlement, 'kind' | 'settledMs' | 'paidMinor' | 'destination'> & { places: number } | null;
  referenceSource: string | null;
  advertisedPremium: Money | null;
  advertisedPremiumPercent: number | null;
  outliers: ('item' | 'delivered')[];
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
    const statement = hasStatements(db) ? db.prepare(`SELECT 1 FROM observations obs
      JOIN valuation_order_lines_v1 l ON l.observation_id=obs.id
      JOIN valuation_orders_v1 j USING(order_key,edition) WHERE obs.offer_id=? AND j.known_ms<=? LIMIT 1`) : null;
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
    const audit = { version: 2, ...q, places, maxAgeMs, scope, freshnessMinutes: Object.fromEntries(policy) };
    const excluded: Record<string, number> = {};
    function exclude(reason: string) { excluded[reason] = (excluded[reason] ?? 0) + 1; }

    // Separate indexed paths let a sale fall inside the window even if its
    // supporting observation predates it. Limit before parsing any snapshots.
    type Stream = 'observation' | 'sale' | 'reference';
    const read = (stream: Stream) => db.prepare(`
      SELECT o.id AS offer, o.provider, ${latest} AS latest,
        m.marketplace, CASE WHEN m.marketplace=1 AND instr(o.external_id, ':')>1
          THEN substr(o.external_id,1,instr(o.external_id,':')-1) END AS scoped_seller,
        ce.saved_ms, d.decided_ms, d.reason AS decision_reason, s.id, s.observed_ms, s.run_id, s.snapshot,
        s.amount, s.currency, d.id AS decision, d.evidence, ${readEvidence},
        v.sold_ms, v.amount AS paid, v.currency AS paid_currency, v.source AS receipt, w.settlement,
        ${stream === 'reference' ? 'u.kind, u.as_of, u.quantity, u.unit_amount, u.currency AS unit_currency, u.source AS line' : 'NULL AS line'}
      FROM product_decisions d JOIN offers o ON o.id=d.offer_id
      ${stream === 'sale' ? 'JOIN valuation_sales_v1 v ON v.offer_id=o.id JOIN observations s ON s.id=v.observation_id'
        : 'JOIN observations s ON s.offer_id=o.id LEFT JOIN valuation_sales_v1 v ON v.offer_id=o.id'}
      LEFT JOIN valuation_settlements_v1 w ON w.observation_id=v.observation_id
      ${stream === 'reference' ? 'JOIN valuation_references_v1 u ON u.observation_id=s.id' : ''}
      JOIN runs r ON r.id=s.run_id
      LEFT JOIN seller_scopes m ON m.offer_id=o.id
      LEFT JOIN collection_events ce ON ce.run_id=s.run_id
      LEFT JOIN provider_runs p ON p.run_id=s.run_id AND p.provider=o.provider
      LEFT JOIN provider_quality q ON q.run_id=s.run_id AND q.provider=o.provider
      WHERE d.active=1 AND ${unavailable ? 'd.offer_id' : 'd.product_id'}=?
        AND ${stream === 'sale' ? 'v.sold_ms' : stream === 'reference' ? 'u.as_of' : 's.observed_ms'} BETWEEN ? AND ?
      LIMIT ?
    `).all(q.through, unavailable ? offerId : productId, q.from, q.through, limit + 1);

    const observations = read('observation');
    const sales = read('sale');
    const references = read('reference');
    const overflow = observations.length + sales.length + references.length > limit;
    const points: Point[] = [];
    const metadata = new Map<string, Pick<Sample, 'seller' | 'link' | 'knownAt' | 'eligibleForBacktest'>>();
    const links = new Map<string, Set<number>>();
    function append(row: (typeof observations)[number], stream: Stream) {
      const sale = stream === 'sale';
      const reference = stream === 'reference';
      const proof: Settlement | null = row.settlement ? JSON.parse(String(row.settlement)) : null;
      if (sale && !proof) return exclude('missing settlement proof');
      if (sale && proof!.settledMs > q.through) return exclude('not yet settled');
      if (sale && proof!.quantity !== q.quantity || reference && row.quantity !== q.quantity) return exclude('different order quantity');
      const s = JSON.parse(String(row.snapshot)) as Snapshot;
      const id = Number(row.id);
      const observedMs = Number(row.observed_ms);
      const at = sale ? Number(row.sold_ms) : reference ? Number(row.as_of) : observedMs;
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
      const lifecycle = storedLifecycle(s, row, observedMs, q.through, policy);
      const values: Partial<Record<PriceKind, Money>> = sale
        ? { sale: { amount: Number(row.paid), currency: String(row.paid_currency) } }
        : reference ? { [String(row.kind)]: { amount: Number(row.unit_amount), currency: String(row.unit_currency) } }
        : prices(s);
      if (!Object.keys(values).length) return exclude('no priced offer or bid');
      for (const [key, original] of Object.entries(values)) {
        const kind = key as PriceKind;
        if (!original || typeof original.currency !== 'string' || typeof original.amount !== 'number') {
          exclude('corrupt price'); continue;
        }
        if (sale && (observedMs > at || s.price.currency !== original.currency ||
            !reconciles({ ...original, soldMs: at }, proof!, q.through))) {
          exclude('invalid settlement'); continue;
        }
        const quote = stream === 'observation' ? inputs.quote(id, kind, q.destination, q.quantity, q.through) : null;
        const charges = reference ? unknownCosts(q.destination, q.quantity) : quote ?? fallback(s, kind, original, q);
        const settledHere = sale && proof?.destination === q.destination;
        if (settledHere) {
          const { tax, duty, fees, premium, shipping } = proof;
          Object.assign(charges, { tax, duty, fees, premium, shipping });
        } else if (stream === 'observation' && charges.premium === undefined &&
            (s.listingType === 'auction' || s.buyerPremium || s.buyerPremiumPercent !== undefined)) {
          // A posted percentage need not be the effective charge for the
          // selected quantity. Never assume zero, or apply it twice.
          charges.premium = null;
        }
        if (quote && quote.currency !== original.currency) { exclude('charge currency mismatch'); continue; }
        const fx = inputs.rate(original.currency, q.currency, at) ??
          bundledRate(original.currency, q.currency, at, maxAgeMs);
        const conversion = deliveredCost(original.amount, original.currency, charges, q.currency, at, fx, maxAgeMs);
        const issue = reference ? 'reference-only' :
          s.shipping === 'pickup' ? 'pickup-only' :
          sale ? (settledHere ? null : 'different-settlement-destination') :
          (s.quantity ?? 1) < q.quantity ? 'insufficient-stock' :
          s.availability === 'unavailable' || s.availability === 'removed' ? 'unavailable' :
          kind === 'buy_now' && (!s.endsAt || !(Date.parse(s.endsAt) > at)) ? 'unverified-auction-deadline' : null;
        if (issue) {
          conversion.reasons.push(issue);
          if (conversion.status !== 'invalid') conversion.status = 'incomplete';
          conversion.totalMinor = conversion.minMinor = conversion.maxMinor = null;
        }
        const ineligible = unavailable ?? (sale || reference || kind === 'bid' ? 'historical only' :
          row.latest !== row.id ? 'superseded' :
          row.sold_ms != null && Number(row.sold_ms) <= q.through
            ? proof && proof.settledMs <= q.through ? 'settled sale recorded' : 'unconfirmed sale recorded' :
          statement?.get(row.offer!, q.through) ? 'statement history requires stock recheck' :
          lifecycle.state !== 'verified_active' ? lifecycle.state :
          issue ?? (conversion.status !== 'complete' ? conversion.status : null));
        const pointId = String(id).padStart(16, '0') + '-' + kind + (reference ? '-' + at : '');
        const seller = row.marketplace === 0 && s.sellerType === 'retailer' ? JSON.stringify([row.provider]) :
          row.marketplace === 1 && s.sellerType === 'marketplace' && row.scoped_seller
            ? JSON.stringify([row.provider, row.scoped_seller]) : undefined;
        const link = typeof s.url === 'string' && s.url.length ? s.url : undefined;
        if (link) {
          const seen = links.get(link) ?? new Set<number>();
          seen.add(Number(row.offer));
          links.set(link, seen);
        }
        // Only timestamped original asks with automatic decisions can stand
        // in for what the system knew at an earlier forecast cutoff.
        const knownAt = row.saved_ms == null ? undefined : Math.max(at, Number(row.saved_ms), Number(row.decided_ms));
        metadata.set(pointId, { seller, link, knownAt, eligibleForBacktest: kind === 'ask' &&
          (row.decision_reason === 'checked_gtin' || row.decision_reason === 'manufacturer_mpn') &&
          original.currency === q.currency && knownAt !== undefined });
        points.push({
          id: pointId, observationId: id, decisionId: Number(row.decision), possibleMirror: false,
          offerId: Number(row.offer), provider: String(row.provider), run: String(row.run_id), at, kind,
          original, charges, chargeSource: settledHere ? String(row.receipt) : quote?.source ?? null,
          saleSource: sale ? String(row.receipt) : null, referenceSource: reference ? String(row.line) : null,
          settlement: sale && proof ? { kind: proof.kind, settledMs: proof.settledMs, paidMinor: proof.paidMinor,
            destination: proof.destination, places: precision(original.currency)! } : null,
          advertisedPremium: reference ? null : s.buyerPremium ?? null,
          advertisedPremiumPercent: reference ? null : s.buyerPremiumPercent ?? null, outliers: [],
          conversion, ineligible,
        });
      }
    }
    if (!overflow) {
      for (const row of observations) append(row, 'observation');
      for (const row of sales) append(row, 'sale');
      for (const row of references) append(row, 'reference');
    }
    for (const p of points) {
      const link = metadata.get(p.id)?.link;
      if (link && links.get(link)!.size > 1) p.possibleMirror = true;
    }
    points.sort((a, b) => b.at - a.at || b.observationId - a.observationId);
    const blocked = overflow ? 'Over 2,000 events. Choose a shorter window.' : unavailable;
    const groups = kinds.map(kind => {
      const rows = blocked ? [] : points.filter(p => p.kind === kind);
      const item: Sample[] = [], delivered: Sample[] = [];
      const missing: Record<string, number> = {};
      for (const p of rows) {
        const sample = { id: p.id, offerId: String(p.offerId), observedAt: p.at,
          nativeCurrency: p.original.currency, ...metadata.get(p.id) };
        const cost = p.conversion;
        if (cost.itemMinor !== null) item.push({ ...sample, amountMinor: cost.itemMinor });
        if (cost.totalMinor !== null) delivered.push({ ...sample, eligibleForBacktest: false, amountMinor: cost.totalMinor });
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
      const comparison = { productId, variant: identity?.variant, condition, region, kind, quantity: q.quantity,
        destination: q.destination, currency: q.currency, nativeCurrencies: [...new Set(rows.map(r => r.original.currency))].sort() };
      return { kind, comparison, observations: rows.length, missing, item: summarize(item), delivered: summarize(delivered) };
    });
    for (const basis of ['item', 'delivered'] as const) {
      const flagged = new Set(groups.flatMap(g => g[basis].outlierIds));
      for (const p of points) if (flagged.has(p.id)) {
        p.outliers.push(basis);
        p.ineligible ??= 'statistical outlier';
      }
    }
    const cheapest = points.filter(p => !p.ineligible).sort((a, b) =>
      a.conversion.totalMinor! - b.conversion.totalMinor! || a.offerId - b.offerId)[0] ?? null;
    return { audit, blocked, excluded, groups, cheapest, points };
  } finally {
    db.exec('ROLLBACK');
  }
}
