import { DatabaseSync } from 'node:sqlite';
import type { Sample } from './distribution.js';
import type { PriceKind } from './inputs.js';
import type { Point } from './report.js';

export class ValuationBudget extends Error {}
type Metadata = Pick<Sample, 'seller' | 'link' | 'knownAt' | 'eligibleForBacktest'>;
export const pageSize = 100;

/** A private SQLite temporary database (empty filename) auto-deletes on
 * close. No ATTACH, temporary inventory schema, URL fetch or long-lived WAL
 * transaction is needed to page the resulting evidence. */
export class EvidenceStore {
  readonly db = new DatabaseSync('');
  private readonly insert;
  private readonly byKind = new Map<PriceKind, {
    count: number; missing: Record<string, number>; currencies: Set<string>;
  }>();
  private remaining = 256 * 1024 * 1024;
  count = 0;

  constructor() {
    this.db.exec(`PRAGMA journal_mode=OFF; PRAGMA cache_size=-4096; PRAGMA temp_store=FILE;
      CREATE TABLE prices(
        id TEXT PRIMARY KEY, offer INTEGER, obs INTEGER, at INTEGER, kind TEXT, item INTEGER, delivered INTEGER,
        eligible INTEGER, link TEXT, metadata TEXT, evidence TEXT, item_out INTEGER DEFAULT 0, delivered_out INTEGER DEFAULT 0
      );
      BEGIN`);
    this.insert = this.db.prepare('INSERT INTO prices(id,offer,obs,at,kind,item,delivered,eligible,link,metadata,evidence) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
  }
  add(p: Point, meta: Metadata) {
    const payload = JSON.stringify(p);
    const fields = JSON.stringify({ ...meta, nativeCurrency: p.original.currency });
    this.remaining -= Buffer.byteLength(payload) + Buffer.byteLength(fields) + Buffer.byteLength(meta.link ?? '') + 128;
    if (this.remaining < 0) throw new ValuationBudget('Valuation exceeds private work budget');
    this.insert.run(p.id, p.offerId, p.observationId, p.at, p.kind, p.conversion.itemMinor, p.conversion.totalMinor,
      Number(p.ineligible === null), meta.link ?? null, fields, payload);
    const group = this.info(p.kind);
    group.count++;
    group.currencies.add(p.original.currency);
    for (const reason of p.conversion.reasons) group.missing[reason] = (group.missing[reason] ?? 0) + 1;
    this.count++;
  }
  info(kind: PriceKind) {
    let value = this.byKind.get(kind);
    if (!value) {
      value = { count: 0, missing: {}, currencies: new Set() };
      this.byKind.set(kind, value);
    }
    return value;
  }
  samples(kind: PriceKind, basis: 'item' | 'delivered') {
    const rows: Sample[] = [];
    let budget = 96 * 1024 * 1024;
    const read = this.db.prepare(`SELECT id,offer,at,metadata,${basis} AS amount FROM prices
      WHERE kind=? AND ${basis} IS NOT NULL`);
    for (const row of read.iterate(kind)) {
      budget -= 400 + Buffer.byteLength(String(row.metadata));
      if (budget < 0) throw new ValuationBudget('Valuation exceeds comparable sample budget');
      const meta = JSON.parse(String(row.metadata));
      rows.push({ ...meta, id: String(row.id), offerId: String(row.offer), observedAt: Number(row.at),
        amountMinor: Number(row.amount), eligibleForBacktest: basis === 'item' && meta.eligibleForBacktest });
    }
    return rows;
  }
  flag(basis: 'item' | 'delivered', ids: string[]) {
    const mark = this.db.prepare('UPDATE prices SET ' + basis + '_out=1 WHERE id=?');
    for (const id of ids) mark.run(id);
  }
  finish() {
    this.db.exec(`CREATE INDEX evidence_order ON prices(at DESC,obs DESC);
      CREATE TABLE mirrors(link TEXT PRIMARY KEY) WITHOUT ROWID;
      INSERT INTO mirrors SELECT link FROM prices WHERE link IS NOT NULL GROUP BY link HAVING min(offer)<>max(offer);
      COMMIT`);
  }
  private read(where: string, limit: number, offset: number) {
    return this.db.prepare(`SELECT p.evidence,p.item_out,p.delivered_out,m.link IS NOT NULL AS mirror
      FROM prices p LEFT JOIN mirrors m ON p.link=m.link ${where} LIMIT ? OFFSET ?`).all(limit, offset).map(row => {
      const p = JSON.parse(String(row.evidence)) as Point;
      p.possibleMirror = Boolean(row.mirror);
      if (row.item_out) p.outliers.push('item');
      if (row.delivered_out) p.outliers.push('delivered');
      if (p.outliers.length) p.ineligible ??= 'statistical outlier';
      return p;
    });
  }
  page(offset: number, limit = pageSize) {
    return this.read('ORDER BY p.at DESC,p.obs DESC,p.rowid ASC', limit, offset);
  }
  winner() {
    return this.read('WHERE eligible=1 AND item_out=0 AND delivered_out=0 ORDER BY delivered,offer', 1, 0)[0] ?? null;
  }
  close() { this.db.close(); }
}
