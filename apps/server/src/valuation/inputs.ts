import { appendStatements, prepareStatements, type Statement } from './statements.js';
import { isDeepStrictEqual } from 'node:util';
import { revisionCosts, selectRevision, validateRevision, type Revision } from './quote-revisions.js';
import type { DatabaseSync } from 'node:sqlite';
import type { Money } from '@pc-scout/core';
import { transaction } from '../inventory/database.js';
import { identityOf, type Snapshot } from '../inventory/identity.js';
import { deliveredCost, validFx, type Costs, type FxSnapshot } from './cost.js';
import { checkedSettlement, destinationPattern, type ProofReader, type Sale } from './proof.js';
export { destinationPattern, type Sale };

export type PriceKind = 'ask' | 'bid' | 'buy_now' | 'sale' | 'procurement' | 'estimate';
export interface Reference {
  kind: 'procurement' | 'estimate';
  observationId: number;
  asOf: number;
  quantity: number;
  unitAmount: number;
  currency: string;
  source: string;
  basis: 'awarded_unit' | 'estimated_unit';
}
export interface Quote extends Omit<Costs, 'revision'> {
  revision?: never;
  observationId: number;
  kind: PriceKind;
  currency: string;
  source: string;
}
export interface Evidence { statements?: Statement[]; revisions?: Revision[]; rates?: FxSnapshot[]; sales?: Sale[]; references?: Reference[]; quotes?: Quote[] }

export const maxAgeMs = 72 * 3600_000;
export function unknownCosts(destination: string, quantity: number): Costs {
  return { destination, quantity, shipping: null, tax: null, duty: null, fees: null };
}

/** An opening price without bid evidence is neither a completed sale nor a bid. */
export function prices(s: Snapshot): Partial<Record<PriceKind, Money>> {
  if (s.listingType === 'auction') {
    const result: Partial<Record<PriceKind, Money>> = {};
    if (s.currentBid && (s.bids == null || s.bids > 0)) result.bid = s.currentBid;
    if (s.buyItNow) result.buy_now = s.buyItNow;
    return result;
  }
  return ['fixed', 'classified', 'best_offer'].includes(s.listingType) ? { ask: s.price } : {};
}

// Version this extension independently of the inventory migration sequence shared with collectors.
const schema = `
  CREATE TABLE IF NOT EXISTS valuation_fx_v1 (
    base TEXT NOT NULL, target TEXT NOT NULL, as_of INTEGER NOT NULL, source TEXT NOT NULL, rate TEXT NOT NULL,
    PRIMARY KEY(base,target,as_of,source)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS valuation_live_fx_v1 (
    id INTEGER PRIMARY KEY CHECK(id = 1), attempted_ms INTEGER, published_ms INTEGER,
    currencies TEXT CHECK(json_valid(currencies))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS valuation_sales_v1 (
    observation_id INTEGER PRIMARY KEY REFERENCES observations(id) ON DELETE CASCADE,
    offer_id INTEGER NOT NULL UNIQUE REFERENCES offers(id) ON DELETE CASCADE,
    sold_ms INTEGER NOT NULL, amount REAL NOT NULL, currency TEXT NOT NULL, source TEXT NOT NULL UNIQUE
  ) STRICT;
  CREATE INDEX IF NOT EXISTS valuation_sales_time ON valuation_sales_v1(sold_ms);
  CREATE TABLE IF NOT EXISTS valuation_settlements_v1 (
    observation_id INTEGER PRIMARY KEY REFERENCES valuation_sales_v1(observation_id) ON DELETE CASCADE,
    digest TEXT NOT NULL UNIQUE, settlement TEXT NOT NULL CHECK(json_valid(settlement))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS valuation_references_v1 (
    observation_id INTEGER NOT NULL REFERENCES observations(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('procurement','estimate')), as_of INTEGER NOT NULL,
    quantity INTEGER NOT NULL, unit_amount REAL NOT NULL, currency TEXT NOT NULL, source TEXT NOT NULL UNIQUE,
    PRIMARY KEY(observation_id,kind,as_of,quantity)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS valuation_reference_time ON valuation_references_v1(as_of);
  CREATE TABLE IF NOT EXISTS valuation_quotes_v1 (
    observation_id INTEGER NOT NULL REFERENCES observations(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, destination TEXT NOT NULL, quantity INTEGER NOT NULL,
    charges TEXT NOT NULL CHECK(json_valid(charges)), source TEXT NOT NULL, currency TEXT NOT NULL,
    PRIMARY KEY(observation_id,kind,destination,quantity)
  ) STRICT;
`;

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new RangeError('Invalid valuation evidence');
}

function reference(source: string) {
  return typeof source === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(source);
}

function observation(db: DatabaseSync, id: number) {
  requireValid(Number.isSafeInteger(id) && id > 0);
  const row = db.prepare('SELECT offer_id, observed_ms, snapshot FROM observations WHERE id=?').get(id);
  requireValid(row);
  return { offer: Number(row.offer_id), at: Number(row.observed_ms), data: JSON.parse(String(row.snapshot)) as Snapshot };
}

export class ValuationInputs {
  private readonly selectRate;
  private readonly selectQuote;

  constructor(private readonly db: DatabaseSync) {
    transaction(db, () => db.exec(schema));
    this.selectRate = db.prepare(`
      SELECT base AS "from", target AS "to", as_of AS asOf, source, rate FROM valuation_fx_v1
      WHERE base=? AND target=? AND as_of<=? ORDER BY as_of DESC, source DESC LIMIT 1
    `);
    this.selectQuote = db.prepare(`
      SELECT charges, source, currency FROM valuation_quotes_v1
      WHERE observation_id=? AND kind=? AND destination=? AND quantity=?
    `);
  }

  rate(from: string, to: string, at: number): FxSnapshot | null {
    if (from === to) return null;
    const row = this.selectRate.get(from, to, at);
    return row ? { from, to, asOf: Number(row.asOf), source: String(row.source), rate: String(row.rate) } : null;
  }

  quote(id: number, kind: PriceKind, destination: string, quantity: number, through = Date.now()): (Omit<Quote, 'revision'> & Costs) | null {
    const row = this.selectQuote.get(id, kind, destination, quantity);
    if (!row) return null;
    const { history, legacy, ...charges } = JSON.parse(String(row.charges));
    if (history) {
      const selected = selectRevision(history, through);
      if (!selected && !legacy) return null;
      if (selected) {
        const r = selected.row;
        const { offer, data } = observation(this.db, id);
        const amount = prices(data)[kind];
        requireValid(amount && offer === r.offerId && r.currency === amount.currency && r.currency === row.currency &&
          r.destination === destination && r.quantity === quantity && r.observationId === id && r.kind === kind);
        return { ...revisionCosts(r, amount.amount, through), observationId: id, kind, source: r.source, currency: r.currency };
      }
    }
    return { ...(history ? legacy : charges), observationId: id, kind, destination, quantity,
      currency: String(row.currency), source: String(row.source) };
  }

  /** Bound startup retries across processes sharing this inventory, including failed calls. */
  reserveFxRefresh(now: number) {
    return Boolean(this.db.prepare(`
      INSERT INTO valuation_live_fx_v1(id,attempted_ms) VALUES(1,?)
      ON CONFLICT(id) DO UPDATE SET attempted_ms=excluded.attempted_ms
      WHERE attempted_ms IS NULL OR attempted_ms <= ?
    `).run(now, now - 3600_000).changes);
  }

  /** Only publications accepted from the network can supply live rates.
   * Neither manually imported rates nor historical rows without a marker qualify. */
  liveFx(now: number) {
    const rows = this.db.prepare(`
      SELECT m.published_ms, j.value AS code, f.rate
        FROM valuation_live_fx_v1 m, json_each(m.currencies) j
        LEFT JOIN valuation_fx_v1 f ON f.base='USD' AND f.source='open.er-api.com'
          AND f.target=j.value AND f.as_of=m.published_ms
        WHERE m.published_ms BETWEEN ? AND ? LIMIT 301
    `).all(now - maxAgeMs, now);
    if (!rows.length || rows.length > 300) return null;
    const asOf = Number(rows[0]!.published_ms);
    const rates: Record<string, number> = { USD: 1 };
    for (const row of rows) {
      const to = String(row.code);
      if (Object.hasOwn(rates, to) || typeof row.rate !== 'string' ||
        !validFx({ from: 'USD', to, asOf, rate: row.rate, source: 'open.er-api.com' })) return null;
      rates[to] = Number(row.rate);
    }
    return { asOf, rates, maxAgeMs };
  }

  recordPublication(rates: FxSnapshot[], now: number) {
    return this.persist({ rates }, now, true);
  }

  record(input: Evidence, now = Date.now(), read?: ProofReader) {
    return this.persist(input, now, false, read);
  }

  /** Replays are no-ops. Conflicting evidence rolls back the whole import. */
  private persist(input: Evidence, now: number, publication: boolean, read?: ProofReader) {
    requireValid(Number.isSafeInteger(now) && now >= 0 && now <= 8640000000000000);
    requireValid(input && Object.keys(input).length && Object.keys(input).every(k => ['rates', 'sales', 'quotes', 'references', 'revisions', 'statements'].includes(k)));
    for (const list of Object.values(input)) requireValid(Array.isArray(list) && list.length <= 2000);
    // Do not hold the writer lock while reading and hashing private receipts.
    const statements = prepareStatements(this.db, input.statements ?? [], now, read);
    const settlements = new Map<Sale, string>();
    for (const sale of input.sales ?? []) {
      requireValid(sale && typeof sale === 'object');
      settlements.set(sale, checkedSettlement(sale, now, read));
    }
    return transaction(this.db, () => {
      const insertRate = this.db.prepare(`
        INSERT INTO valuation_fx_v1 VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING
      `);
      const checkRate = this.db.prepare('SELECT rate FROM valuation_fx_v1 WHERE base=? AND target=? AND as_of=? AND source=?');
      const added = { rates: 0, sales: 0, quotes: 0 };
      for (const fx of input.rates ?? []) {
        requireValid(fx && validFx(fx) && fx.asOf <= now && reference(fx.source));
        const key = [fx.from, fx.to, fx.asOf, fx.source] as const;
        if (insertRate.run(...key, fx.rate).changes) added.rates++;
        else requireValid(checkRate.get(...key)?.rate === fx.rate);
      }
      if (publication) {
        const rates = input.rates!;
        const asOf = rates[0]?.asOf;
        requireValid(asOf && rates.every(r => r.asOf === asOf &&
          (r.from === 'USD' && r.source === 'open.er-api.com' ||
            r.to === 'USD' && r.source === 'open.er-api.com.inverse')));
        const codes = rates.filter(r => r.from === 'USD').map(r => r.to).sort();
        requireValid(codes.length && codes.length <= 300 && new Set(codes).size === codes.length);
        const currencies = JSON.stringify(codes);
        const current = this.db.prepare('SELECT published_ms, currencies FROM valuation_live_fx_v1').get();
        // A delayed reply can contribute historical quotes without replacing a newer publication.
        if (current?.published_ms === asOf) requireValid(current.currencies === currencies);
        else if (asOf > Number(current?.published_ms ?? 0)) {
          this.db.prepare(`INSERT INTO valuation_live_fx_v1(id,published_ms,currencies) VALUES(1,?,?)
            ON CONFLICT(id) DO UPDATE SET published_ms=excluded.published_ms,currencies=excluded.currencies`)
            .run(asOf, currencies);
        }
      }
      let references = 0;
      for (const line of input.references ?? []) {
        requireValid(line && reference(line.source) && Number.isSafeInteger(line.asOf) && line.asOf <= now
          && Number.isSafeInteger(line.quantity) && line.quantity > 0 && line.quantity <= 1000
          && (line.kind === 'procurement' && line.basis === 'awarded_unit'
            || line.kind === 'estimate' && line.basis === 'estimated_unit'));
        const { data } = observation(this.db, line.observationId);
        requireValid(!identityOf(data).problem && deliveredCost(line.unitAmount, line.currency,
          unknownCosts('US', line.quantity), line.currency, line.asOf, null, maxAgeMs).itemMinor !== null);
        requireValid(!this.db.prepare('SELECT 1 FROM valuation_sales_v1 WHERE source=?').get(line.source));
        const args = [line.observationId, line.kind, line.asOf, line.quantity, line.unitAmount, line.currency, line.source] as const;
        if (this.db.prepare('INSERT INTO valuation_references_v1 VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING').run(...args).changes) {
          references++;
        } else requireValid(this.db.prepare(`
          SELECT 1 FROM valuation_references_v1 WHERE observation_id=? AND kind=? AND as_of=? AND quantity=?
            AND unit_amount=? AND currency=? AND source=?
        `).get(...args));
      }
      for (const sale of input.sales ?? []) {
        const { offer, at, data } = observation(this.db, sale.observationId);
        requireValid(!identityOf(data).problem && data.listingType !== 'wanted' && sale.currency === data.price.currency);
        requireValid(sale.verified === true && reference(sale.source) && Number.isSafeInteger(sale.soldMs)
          && sale.soldMs >= at && sale.soldMs <= now && deliveredCost(sale.amount, sale.currency, unknownCosts('US', 1),
            sale.currency, sale.soldMs, null, maxAgeMs).itemMinor !== null);
        requireValid(!this.db.prepare('SELECT 1 FROM valuation_references_v1 WHERE source=?').get(sale.source));
        const args = [sale.observationId, offer, sale.soldMs, sale.amount, sale.currency, sale.source] as const;
        if (!this.db.prepare('INSERT INTO valuation_sales_v1 VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING').run(...args).changes) requireValid(this.db.prepare(`
          SELECT 1 FROM valuation_sales_v1 WHERE observation_id=? AND offer_id=? AND sold_ms=? AND amount=? AND currency=? AND source=?
        `).get(...args));
        const proof = [sale.observationId, sale.proof.sha256, settlements.get(sale)!] as const;
        if (this.db.prepare('INSERT INTO valuation_settlements_v1 VALUES(?,?,?) ON CONFLICT DO NOTHING').run(...proof).changes) {
          added.sales++;
        } else {
          requireValid(this.db.prepare('SELECT 1 FROM valuation_settlements_v1 WHERE observation_id=? AND digest=? AND settlement=?').get(...proof));
        }
      }
      for (const q of input.quotes ?? []) {
        requireValid(q && typeof q === 'object' && !('revision' in q) && ['ask', 'bid', 'buy_now'].includes(q.kind));
        const { at, data } = observation(this.db, q.observationId);
        const money = prices(data)[q.kind];
        requireValid(money && typeof money.amount === 'number' && money.currency === q.currency && reference(q.source) && typeof q.destination === 'string'
          && destinationPattern.test(q.destination) && q.quantity <= 1000
          && deliveredCost(money.amount, q.currency, q, q.currency, at, null, maxAgeMs).status !== 'invalid');
        const key = [q.observationId, q.kind, q.destination, q.quantity] as const;
        const charges = JSON.stringify({ shipping: q.shipping && { min: q.shipping.min, max: q.shipping.max },
          tax: q.tax, duty: q.duty, fees: q.fees, premium: q.premium });
        const args = [...key, charges, q.source, q.currency] as const;
        if (this.db.prepare('INSERT INTO valuation_quotes_v1 VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING').run(...args).changes) {
          added.quotes++;
        } else {
          const previous = this.selectQuote.get(...key);
          requireValid(previous && q.source === previous.source && q.currency === previous.currency);
          const { history, legacy, ...original } = JSON.parse(String(previous.charges));
          requireValid(isDeepStrictEqual(history ? legacy : original, JSON.parse(charges)));
        }
      }
      let revisions = 0;
      for (const r of input.revisions ?? []) {
        validateRevision(r, now);
        const { data, offer, at } = observation(this.db, r.observationId);
        const amount = prices(data)[r.kind];
        requireValid(amount && amount.currency === r.currency && r.offerId === offer && r.recordedMs >= at &&
          r.effectiveMs >= at && r.expiresMs > r.recordedMs);
        const when = Math.max(r.effectiveMs, r.recordedMs);
        const costs = revisionCosts(r, amount.amount, when);
        requireValid(deliveredCost(amount.amount, r.currency, costs, r.currency, when, null, 0).status !== 'invalid');
        const key = [r.observationId, r.kind, r.destination, r.quantity] as const;
        const previous = this.selectQuote.get(...key);
        requireValid(!previous || previous.currency === r.currency);
        // Keep the existing retention, backup and erasure boundary. The
        // original quote can be replayed independently of later revisions.
        const old = previous ? JSON.parse(String(previous.charges)) :
          { shipping: null, fees: null, duty: null, tax: null, premium: null };
        const history: Revision[] = old.history ?? [];
        const duplicate = history.find(x => x.source === r.source);
        if (duplicate) { requireValid(isDeepStrictEqual(duplicate, r)); continue; }
        const prior = history.at(-1);
        requireValid(history.length < 64 && r.source !== previous?.source && r.replaces === (prior?.source ?? previous?.source ?? null) &&
          (!prior || r.recordedMs > prior.recordedMs && r.effectiveMs >= prior.effectiveMs));
        const charges = JSON.stringify({ shipping: null, fees: null, duty: null, tax: null, premium: null,
          legacy: old.history ? old.legacy : previous ? old : null, history: [...history, r] });
        this.db.prepare(`INSERT INTO valuation_quotes_v1 VALUES(?,?,?,?,?,?,?)
          ON CONFLICT(observation_id,kind,destination,quantity) DO UPDATE SET charges=excluded.charges`)
          .run(...key, charges, previous?.source ?? r.source, r.currency);
        revisions++;
      }
      return { ...added, ...(input.statements && { statements: appendStatements(this.db, statements, now) }),
        ...(input.references && { references }), ...(input.revisions && { revisions }) };
    });
  }
}
