import { installed as hasStatements } from './statements.js';
import { readEvidence, storedLifecycle } from '../inventory/freshness.js';
import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { EvidenceStore, pageSize } from './evidence-store.js';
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
  cursor?: string;
}

const kinds: PriceKind[] = ['ask', 'buy_now', 'bid', 'sale', 'procurement', 'estimate'];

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
function evaluate(db: DatabaseSync, inputs: ValuationInputs, policy: FreshnessPolicy, offerId: number, q: Comparison, spool: EvidenceStore) {
    const places = precision(q.currency);
    if (!validId(offerId) || places === null || !destinationPattern.test(q.destination) || !validId(q.quantity) ||
      q.quantity > 1000 || !Number.isSafeInteger(q.from) || !Number.isSafeInteger(q.through) ||
      q.from < 0 || q.from > q.through || q.through > 8640000000000000) throw new RangeError('Invalid comparison');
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
    // supporting observation predates it. Stream snapshots one at a time.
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
    `).iterate(q.through, unavailable ? offerId : productId, q.from, q.through);

    let events = 0;
    // Reuse only the last matching snapshot and decision, scoped
    // to this read transaction. Recheck each price, quote, proof and clock.
    let prior: { raw: string; decision: number; evidence: string; data: Snapshot } | undefined;
    function append(row: ReturnType<typeof read> extends Iterable<infer Row> ? Row : never, stream: Stream) {
      const sale = stream === 'sale';
      const reference = stream === 'reference';
      const proof: Settlement | null = row.settlement ? JSON.parse(String(row.settlement)) : null;
      if (sale && !proof) return exclude('missing settlement proof');
      if (sale && proof!.settledMs > q.through) return exclude('not yet settled');
      if (sale && proof!.quantity !== q.quantity || reference && row.quantity !== q.quantity) return exclude('different order quantity');
      const raw = String(row.snapshot);
      const repeat = prior && prior.decision === row.decision && prior.raw === raw && prior.evidence === row.evidence
        ? prior.data : undefined;
      const s = repeat ?? (JSON.parse(raw) as Snapshot);
      const id = Number(row.id);
      const observedMs = Number(row.observed_ms);
      if (reference && observedMs > q.through) return exclude('reference observation after cutoff');
      const at = sale ? Number(row.sold_ms) : reference ? Number(row.as_of) : observedMs;
      if (!s?.price || !s.specs || !Array.isArray(s.flags) || typeof s.title !== 'string' ||
          s.price.amount !== row.amount || s.price.currency !== row.currency) return exclude('corrupt observation');
      if (!unavailable && !repeat) {
        if (market(s) !== region) return exclude('different market');
        if (s.condition !== condition) return exclude('different condition');
        // Re-evaluate every distinct snapshot. Never project today's link
        // back onto an older SKU, mixed lot or incompatible pack.
        const historical = identityOf(s);
        const decision = JSON.parse(String(row.evidence)) as { identity: Identity };
        if (historical.problem === 'mixed_offer' || conflicts(identity!, historical) ||
            JSON.stringify(historical) !== JSON.stringify(decision.identity)) return exclude('different identity');
        prior = { raw, decision: Number(row.decision), evidence: String(row.evidence), data: s };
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
        // Only timestamped original asks with automatic decisions can stand
        // in for what the system knew at an earlier forecast cutoff.
        const knownAt = row.saved_ms == null ? undefined : Math.max(at, Number(row.saved_ms), Number(row.decided_ms));
        const metadata = { seller, link, knownAt, eligibleForBacktest: kind === 'ask' &&
          (row.decision_reason === 'checked_gtin' || row.decision_reason === 'manufacturer_mpn') &&
          original.currency === q.currency && knownAt !== undefined };
        spool.add({
          id: pointId, observationId: id, decisionId: Number(row.decision), possibleMirror: false,
          offerId: Number(row.offer), provider: String(row.provider), run: String(row.run_id), at, kind,
          original, charges, chargeSource: settledHere ? String(row.receipt) : quote?.source ?? null,
          saleSource: sale ? String(row.receipt) : null, referenceSource: reference ? String(row.line) : null,
          settlement: sale && proof ? { kind: proof.kind, settledMs: proof.settledMs, paidMinor: proof.paidMinor,
            destination: proof.destination, places: precision(original.currency)! } : null,
          advertisedPremium: reference ? null : s.buyerPremium ?? null,
          advertisedPremiumPercent: reference ? null : s.buyerPremiumPercent ?? null, outliers: [],
          conversion, ineligible,
        }, metadata);
      }
    }
    for (const stream of ['observation', 'sale', 'reference'] as const) {
      for (const row of read(stream)) {
        events++;
        append(row, stream);
      }
    }
    const blocked = unavailable;
    const groups = kinds.map(kind => {
      const { count, missing, currencies } = blocked
        ? { count: 0, missing: {}, currencies: new Set<string>() } : spool.info(kind);
      const summarize = (basis: 'item' | 'delivered') => {
        const samples = count ? spool.samples(kind, basis) : [];
        const stats = distribution(samples, q.from, q.through);
        spool.flag(basis, stats.outlierIds);
        const omitted = count - samples.length;
        if (omitted && stats.count) {
          stats.factors.push(omitted + ' price observations lack comparable amounts');
          if (omitted > samples.length) stats.confidence = 'low';
        }
        return { ...stats, omitted, outlierIds: stats.outlierIds.slice(0, pageSize),
          additionalOutlierIds: Math.max(0, stats.outlierIds.length - pageSize) };
      };
      const comparison = { productId, variant: identity?.variant, condition, region, kind, quantity: q.quantity,
        destination: q.destination, currency: q.currency, nativeCurrencies: [...currencies].sort() };
      return { kind, comparison, observations: count, missing, item: summarize('item'), delivered: summarize('delivered') };
    });
    spool.finish();
    return { audit, blocked, excluded, groups, cheapest: spool.winner(), points: spool.page(0),
      events, evidenceCount: spool.count };
}

export class StaleValuation extends Error {}
type Complete = NonNullable<ReturnType<typeof evaluate>>;
interface SnapshotPage {
  result: Complete;
  store: EvidenceStore;
  scope: string;
  expires: number;
  timer: NodeJS.Timeout;
}
const snapshots = new WeakMap<DatabaseSync, Map<string, SnapshotPage>>();

function discard(pages: Map<string, SnapshotPage>, id: string) {
  const page = pages.get(id);
  if (!page) return;
  pages.delete(id);
  clearTimeout(page.timer);
  page.store.close();
}

export function closeValuations(db: DatabaseSync) {
  const pages = snapshots.get(db);
  if (pages) for (const id of pages.keys()) discard(pages, id);
}

export function report(db: DatabaseSync, inputs: ValuationInputs, policy: FreshnessPolicy, offerId: number, q: Comparison) {
  const pages = snapshots.get(db) ?? new Map<string, SnapshotPage>();
  snapshots.set(db, pages);
  const next = (id: string, at: number, total: number) => at + pageSize < total ? id + ':' + (at + pageSize) : null;
  db.exec('BEGIN');
  try {
    // Pin the inventory before comparing both same-connection and external
    // writer epochs. Page reads do not hold an open inventory transaction.
    db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get();
    const stamp = db.prepare('SELECT total_changes() AS local,data_version AS other FROM pragma_data_version').get();
    const scope = JSON.stringify([offerId, q.from, q.through, q.destination, q.quantity, q.currency, [...policy], stamp]);
    if (q.cursor !== undefined) {
      const [id, start] = q.cursor.split(':');
      const offset = Number(start);
      const page = id ? pages.get(id) : undefined;
      if (!id || !page || q.cursor !== id + ':' + offset || !Number.isSafeInteger(offset) || offset < 0 ||
          offset % pageSize !== 0 || offset >= page.result.evidenceCount || page.scope !== scope || page.expires <= Date.now()) {
        if (id) discard(pages, id);
        throw new StaleValuation();
      }
      return { ...structuredClone(page.result), points: page.store.page(offset), offset,
        previousCursor: offset > 0 ? id + ':' + (offset - pageSize) : null,
        nextCursor: next(id, offset, page.result.evidenceCount) };
    }
    const spool = new EvidenceStore();
    let retained = false;
    try {
      const result = evaluate(db, inputs, policy, offerId, q, spool);
      if (!result) return null;
      const id = randomUUID();
      const nextCursor = next(id, 0, result.evidenceCount);
      if (nextCursor) {
        while (pages.size >= 2) discard(pages, pages.keys().next().value!);
        const expires = Date.now() + 120000;
        const timer = setTimeout(() => discard(pages, id), 120000);
        timer.unref();
        pages.set(id, { result: structuredClone({ ...result, points: [] }), store: spool, scope, expires, timer });
        retained = true;
      }
      return { ...result, nextCursor, previousCursor: null as string | null, offset: 0 };
    } finally { if (!retained) spool.close(); }
  } finally { db.exec('ROLLBACK'); }
}
