import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import type { ProofReader } from './proof.js';
import { withInventory } from './audit/database.js';
import { auditWithin } from './audit/reconcile.js';
import type { DatabaseSync } from 'node:sqlite';
import { identityOf, type Snapshot } from '../inventory/identity.js';
import { precision } from './cost.js';

export interface StatementLine {
  key: string;
  observationId: number;
  quantity: number;
  unitMinor: number;
  chargesMinor: number;
}

export interface Statement {
  order: string;
  edition: string;
  previous: string | null;
  action: 'settled' | 'refund' | 'cancel' | 'correction';
  currency: string;
  soldMs: number;
  settledMs: number;
  knownMs: number;
  paidMinor: number;
  unallocatedMinor: number;
  verified: true;
  sha256: string;
  lines: StatementLine[];
}

function valid(condition: unknown): asserts condition {
  if (!condition) throw RangeError('Invalid or conflicting statement evidence');
}
const amount = (n: number) => Number.isSafeInteger(n) && n >= 0;
const key = (s: string) => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(s);
function fields(record: object, allowed: string) {
  valid(record && Object.keys(record).every(k => allowed.split(' ').includes(k)));
}

/** Stage complete, redacted order states. Quantities are whole listings
 * remaining after the event. A multi-item order cannot imply any unit price. */
export function stageStatement(db: DatabaseSync, s: Statement, now: number) {
  fields(s, 'order edition previous action currency soldMs settledMs knownMs paidMinor unallocatedMinor verified sha256 lines');
  valid(s.verified === true && key(s.order) && key(s.edition) && (s.previous === null || key(s.previous)) &&
    s.previous !== s.edition && ['settled', 'refund', 'cancel', 'correction'].includes(s.action) &&
    (s.previous === null) === (s.action === 'settled') && precision(s.currency) !== null &&
    typeof s.sha256 === 'string' && /^[0-9a-f]{64}$/.test(s.sha256) && amount(s.soldMs) &&
    amount(s.settledMs) && amount(s.knownMs) && s.soldMs <= s.settledMs && s.settledMs <= s.knownMs &&
    s.knownMs <= now && amount(s.paidMinor) && amount(s.unallocatedMinor) &&
    Array.isArray(s.lines) && s.lines.length && s.lines.length <= 100);
  const seen = new Set<string>();
  let total = BigInt(s.unallocatedMinor);
  const lookup = db.prepare('SELECT snapshot,observed_ms,currency,amount FROM observations WHERE id=?');
  for (const l of s.lines) {
    fields(l, 'key observationId quantity unitMinor chargesMinor');
    valid(key(l.key) && !seen.has(l.key) && amount(l.observationId) && l.observationId > 0 &&
      amount(l.quantity) && l.quantity <= 1000 && amount(l.unitMinor) && l.unitMinor > 0 && amount(l.chargesMinor) &&
      (l.quantity || !l.chargesMinor) && (s.action !== 'settled' || l.quantity) && (s.action !== 'cancel' || !l.quantity));
    seen.add(l.key);
    const row = lookup.get(l.observationId);
    valid(row && Number(row.observed_ms) <= s.soldMs && row.currency === s.currency);
    const data = JSON.parse(String(row.snapshot)) as Snapshot;
    valid(data?.price?.currency === s.currency && data.price.amount === row.amount && data.listingType !== 'wanted' &&
      !identityOf(data).problem);
    total += BigInt(l.unitMinor) * BigInt(l.quantity) + BigInt(l.chargesMinor);
  }
  valid(total === BigInt(s.paidMinor) && (s.action !== 'cancel' || !s.paidMinor));
}

const schema = `
  CREATE TABLE IF NOT EXISTS valuation_orders_v1 (
    order_key TEXT NOT NULL, edition TEXT NOT NULL, known_ms INTEGER NOT NULL,
    digest TEXT NOT NULL UNIQUE, header TEXT NOT NULL CHECK(json_valid(header)),
    PRIMARY KEY(order_key,edition), UNIQUE(order_key,known_ms)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS valuation_order_lines_v1 (
    order_key TEXT NOT NULL, edition TEXT NOT NULL, line TEXT NOT NULL,
    observation_id INTEGER NOT NULL REFERENCES observations(id) ON DELETE CASCADE,
    quantity INTEGER NOT NULL, unit_minor INTEGER NOT NULL, charges_minor INTEGER NOT NULL,
    PRIMARY KEY(order_key,edition,line),
    FOREIGN KEY(order_key,edition) REFERENCES valuation_orders_v1(order_key,edition) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX IF NOT EXISTS valuation_order_observation ON valuation_order_lines_v1(observation_id);
  CREATE TRIGGER IF NOT EXISTS valuation_erase_order BEFORE DELETE ON observations BEGIN
    DELETE FROM valuation_orders_v1 WHERE order_key IN
      (SELECT order_key FROM valuation_order_lines_v1 WHERE observation_id=old.id);
  END;
  CREATE TRIGGER IF NOT EXISTS valuation_guard_sale BEFORE INSERT ON valuation_sales_v1
    WHEN EXISTS(SELECT 1 FROM valuation_order_lines_v1 l JOIN observations o ON o.id=l.observation_id
                WHERE o.offer_id=new.offer_id)
    BEGIN SELECT RAISE(ABORT,'Offer already has statement evidence'); END;
  CREATE TRIGGER IF NOT EXISTS valuation_guard_proof BEFORE INSERT ON valuation_settlements_v1
    WHEN EXISTS(SELECT 1 FROM valuation_orders_v1 WHERE digest=new.digest)
    BEGIN SELECT RAISE(ABORT,'Document already assigned'); END;
`;

export function installed(db: DatabaseSync) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='valuation_orders_v1'").get();
}

function read(db: DatabaseSync, order: string, edition: string) {
  const row = db.prepare('SELECT header,digest FROM valuation_orders_v1 WHERE order_key=? AND edition=?').get(order, edition);
  if (!row) return null;
  const lines = db.prepare(`SELECT line AS key, observation_id AS observationId, quantity, unit_minor AS unitMinor,
    charges_minor AS chargesMinor FROM valuation_order_lines_v1 WHERE order_key=? AND edition=? ORDER BY line`)
    .all(order, edition).map(line => ({ ...line }));
  return { ...JSON.parse(String(row.header)), sha256: row.digest, lines } as Statement;
}


export function prepareStatements(db: DatabaseSync, statements: Statement[], now: number, reader?: ProofReader) {
  let budget = 50_000_000, count = 0;
  const documents = new Set<string>();
  return statements.map(s => {
    stageStatement(db, s, now);
    valid(reader && (count += s.lines.length) <= 2000);
    if (!documents.has(s.sha256)) {
      const bytes = reader(s.sha256);
      valid(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 5_000_000 && (budget -= bytes.length) >= 0 &&
        createHash('sha256').update(bytes).digest('hex') === s.sha256);
      documents.add(s.sha256);
    }
    return { ...s, lines: s.lines.slice().sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0) };
  });
}

/** Caller owns the transaction. Check observations again under its write lock. */
export function appendStatements(db: DatabaseSync, statements: Statement[], now: number) {
  if (statements.length) db.exec(schema);
  let added = 0, lines = 0;
  for (const s of statements) {
    stageStatement(db, s, now);
    const prior = read(db, s.order, s.edition);
    if (prior) { valid(isDeepStrictEqual(prior, s)); continue; }
    valid(!db.prepare('SELECT 1 FROM valuation_settlements_v1 WHERE digest=?').get(s.sha256));
    const head = db.prepare('SELECT edition FROM valuation_orders_v1 WHERE order_key=? ORDER BY known_ms DESC LIMIT 1').get(s.order);
    valid((head?.edition ?? null) === s.previous);
    if (s.previous) {
      const before = read(db, s.order, s.previous)!;
      valid(s.currency === before.currency && s.soldMs === before.soldMs && s.knownMs > before.knownMs &&
        s.settledMs >= before.settledMs && s.lines.length === before.lines.length);
      let removed = 0;
      for (const [i, line] of s.lines.entries()) {
        const old = before.lines[i]!;
        valid(old.key === line.key && old.observationId === line.observationId);
        if (s.action !== 'correction') valid(line.unitMinor === old.unitMinor && line.quantity <= old.quantity);
        removed += old.quantity - line.quantity;
      }
      if (s.action === 'refund') valid(removed > 0 && s.paidMinor < before.paidMinor);
    }
    const { lines: entries, sha256, ...header } = s;
    db.prepare('INSERT INTO valuation_orders_v1 VALUES(?,?,?,?,?)').run(s.order, s.edition, s.knownMs, sha256, JSON.stringify(header));
    const add = db.prepare('INSERT INTO valuation_order_lines_v1 VALUES(?,?,?,?,?,?,?)');
    for (const l of entries) {
      valid(!db.prepare(`SELECT 1 FROM valuation_sales_v1 v JOIN observations o ON o.offer_id=v.offer_id
        WHERE o.id=?`).get(l.observationId));
      add.run(s.order, s.edition, l.key, l.observationId, l.quantity, l.unitMinor, l.chargesMinor);
    }
    added++;
    lines += entries.length;
  }
  return { added, lines, replayed: statements.length - added };
}

/** Read-through migration. A v1 receipt is a one-line order and never
 * copied to a second proof table. The entire comparison sees one snapshot. */
export function statementSummary(file: string, through: number) {
  valid(amount(through) && through <= 8640000000000000);
  return withInventory(file, (db, extensions) => {
    const legacy = auditWithin(db, extensions, through);
    const currencies: Record<string, { paidMinor: string; units: number; unassignedMinor: string }> = {};
    for (const [code, totals] of Object.entries(legacy.currencies)) {
      currencies[code] = { paidMinor: totals.paidMinor, units: totals.units, unassignedMinor: '0' };
    }
    let orders = legacy.states.reconciled, lines = orders, held = 0, reversals = 0;
    if (installed(db)) {
      const heads = db.prepare(`SELECT order_key,edition FROM valuation_orders_v1 a
        WHERE known_ms<=? AND NOT EXISTS(SELECT 1 FROM valuation_orders_v1 b
          WHERE b.order_key=a.order_key AND b.known_ms>a.known_ms AND b.known_ms<=?)`).iterate(through, through);
      for (const row of heads) {
        const s = read(db, String(row.order_key), String(row.edition))!;
        stageStatement(db, s, through);
        orders++;
        const totals = currencies[s.currency] ??= { paidMinor: '0', units: 0, unassignedMinor: '0' };
        if (s.unallocatedMinor) {
          totals.unassignedMinor = String(BigInt(totals.unassignedMinor) + BigInt(s.unallocatedMinor));
          held += s.lines.length;
          continue;
        }
        totals.paidMinor = String(BigInt(totals.paidMinor) + BigInt(s.paidMinor));
        for (const line of s.lines) if (line.quantity) {
          lines++;
          totals.units += line.quantity;
        }
      }
      reversals = Number(db.prepare(`SELECT count(*) AS n FROM valuation_orders_v1
        WHERE known_ms<=? AND json_extract(header,'$.action') IN ('refund','cancel')`).get(through)!.n);
    }
    return { through, orders, lines, held, reversals, currencies, legacyOrders: legacy.states.reconciled };
  });
}
