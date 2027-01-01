import type { DatabaseSync } from 'node:sqlite';
import type { Money } from '@pc-scout/core';
import { transaction } from '../inventory/database.js';
import type { Snapshot } from '../inventory/identity.js';
import { deliveredCost, validFx, type Costs, type FxSnapshot } from './cost.js';

export type PriceKind = 'ask' | 'bid' | 'buy_now' | 'sale';
export interface Sale {
  observationId: number;
  soldMs: number;
  amount: number;
  currency: string;
  verified: true;
  source: string;
}
export interface Quote extends Costs {
  observationId: number;
  kind: PriceKind;
  currency: string;
  source: string;
}
export interface Evidence { rates?: FxSnapshot[]; sales?: Sale[]; quotes?: Quote[] }

export const maxAgeMs = 72 * 3600_000;
export const destinationPattern = /^[A-Z]{2}(?:-[A-Z0-9]{1,12})?$/;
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

  quote(id: number, kind: PriceKind, destination: string, quantity: number): Quote | null {
    const row = this.selectQuote.get(id, kind, destination, quantity);
    if (!row) return null;
    return { ...JSON.parse(String(row.charges)), observationId: id, kind, destination, quantity,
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

  record(input: Evidence, now = Date.now()) {
    return this.persist(input, now, false);
  }

  /** Replays are no-ops. Conflicting evidence rolls back the whole import. */
  private persist(input: Evidence, now: number, publication: boolean) {
    requireValid(input && Object.keys(input).length && Object.keys(input).every(k => ['rates', 'sales', 'quotes'].includes(k)));
    for (const list of Object.values(input)) requireValid(Array.isArray(list) && list.length <= 2000);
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
      for (const sale of input.sales ?? []) {
        requireValid(sale && typeof sale === 'object');
        const { offer, at } = observation(this.db, sale.observationId);
        requireValid(sale.verified === true && reference(sale.source) && Number.isSafeInteger(sale.soldMs)
          && sale.soldMs >= at && sale.soldMs <= now && deliveredCost(sale.amount, sale.currency, unknownCosts('US', 1),
            sale.currency, sale.soldMs, null, maxAgeMs).itemMinor !== null);
        const args = [sale.observationId, offer, sale.soldMs, sale.amount, sale.currency, sale.source] as const;
        if (this.db.prepare('INSERT INTO valuation_sales_v1 VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING').run(...args).changes) {
          added.sales++;
        } else requireValid(this.db.prepare(`
          SELECT 1 FROM valuation_sales_v1 WHERE observation_id=? AND offer_id=? AND sold_ms=? AND amount=? AND currency=? AND source=?
        `).get(...args));
      }
      for (const q of input.quotes ?? []) {
        requireValid(q && ['ask', 'bid', 'buy_now', 'sale'].includes(q.kind));
        const { at, data } = observation(this.db, q.observationId);
        const money = q.kind === 'sale'
          ? this.db.prepare('SELECT amount, currency FROM valuation_sales_v1 WHERE observation_id=?').get(q.observationId)
          : prices(data)[q.kind];
        requireValid(money && typeof money.amount === 'number' && money.currency === q.currency && reference(q.source) && typeof q.destination === 'string'
          && destinationPattern.test(q.destination) && q.quantity <= 1000 && (q.kind !== 'sale' || q.quantity === 1)
          && deliveredCost(money.amount, q.currency, q, q.currency, at, null, maxAgeMs).status !== 'invalid');
        const key = [q.observationId, q.kind, q.destination, q.quantity] as const;
        const charges = JSON.stringify({ shipping: q.shipping && { min: q.shipping.min, max: q.shipping.max },
          tax: q.tax, duty: q.duty, fees: q.fees });
        const args = [...key, charges, q.source, q.currency] as const;
        if (this.db.prepare('INSERT INTO valuation_quotes_v1 VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING').run(...args).changes) {
          added.quotes++;
        } else requireValid(this.db.prepare(`
          SELECT 1 FROM valuation_quotes_v1 WHERE observation_id=? AND kind=? AND destination=? AND quantity=?
            AND charges=? AND source=? AND currency=?
        `).get(...args));
      }
      return added;
    });
  }
}
