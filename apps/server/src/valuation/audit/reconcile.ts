import { documentCounts, type AuditDocuments } from './documents.js';
import type { DatabaseSync } from 'node:sqlite';
import { identityOf, type Snapshot } from '../../inventory/identity.js';
import { deliveredCost } from '../cost.js';
import { reconciles, type Settlement } from '../proof.js';
import { withInventory } from './database.js';

function rows(db: DatabaseSync, proofs: boolean, references: boolean) {
  return db.prepare(`
    SELECT a.amount, a.currency, a.sold_ms, a.offer_id, a.source, s.offer_id AS linked, s.observed_ms,
      s.snapshot, s.amount AS ask, s.currency AS native, o.id AS offer,
      ${proofs ? 'p.settlement, p.digest' : 'NULL AS settlement, NULL AS digest'},
      ${references ? 'EXISTS (SELECT 1 FROM valuation_references_v1 r WHERE r.source=a.source)' : '0'} AS reused
    FROM valuation_sales_v1 a
    LEFT JOIN observations s ON s.id=a.observation_id
    LEFT JOIN offers o ON o.id=a.offer_id
    ${proofs ? 'LEFT JOIN valuation_settlements_v1 p ON p.observation_id=a.observation_id' : ''}
    ORDER BY a.observation_id
  `).iterate();
}

type Row = ReturnType<typeof rows> extends Iterable<infer R> ? R : never;
function eligible(row: Row) {
  try {
    const s = JSON.parse(String(row.snapshot)) as Snapshot;
    return row.offer === row.offer_id && row.linked === row.offer_id && !row.reused &&
      /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(String(row.source)) &&
      Number.isSafeInteger(row.observed_ms) && Number(row.observed_ms) >= 0 &&
      Number.isSafeInteger(row.sold_ms) && Number(row.observed_ms) <= Number(row.sold_ms) &&
      s.price.amount === row.ask && s.price.currency === row.native && row.currency === row.native &&
      s.listingType !== 'wanted' && !identityOf(s).problem && s;
  } catch { return false; }
}

interface Totals {
  orders: number;
  units: number;
  paidMinor: string;
  completeDelivered: number;
  deliveredMinor: string;
}
export function auditInventory(path: string, now = Date.now(), options?: AuditDocuments) {
  if (!Number.isSafeInteger(now) || now < 0 || now > 8640000000000000) throw RangeError('Invalid audit time');
  return withInventory(path, (db, extensions) => auditWithin(db, extensions, now, options));
}

export function auditWithin(db: DatabaseSync, extensions: string[], now: number, options?: AuditDocuments) {
    const sales = extensions.includes('valuation_sales_v1');
    const proofs = extensions.includes('valuation_settlements_v1');
    const observations = Number(db.prepare('SELECT count(*) AS n FROM observations').get()!.n);
    const settlements = proofs ? Number(db.prepare('SELECT count(*) AS n FROM valuation_settlements_v1').get()!.n) : 0;
    const states = { legacy: 0, invalidObservation: 0, invalidProof: 0, future: 0, reconciled: 0 };
    const currencies: Record<string, Totals> = {};
    let claims = 0, linked = 0;
    if (sales) for (const row of rows(db, proofs, extensions.includes('valuation_references_v1'))) {
      claims++;
      if (row.settlement === null) { states.legacy++; continue; }
      linked++;
      const snapshot = eligible(row);
      if (!snapshot) { states.invalidObservation++; continue; }
      const sale = { soldMs: Number(row.sold_ms), amount: Number(row.amount), currency: String(row.currency) };
      let proof: Settlement;
      try { proof = JSON.parse(String(row.settlement)); }
      catch { states.invalidProof++; continue; }
      if (sale.soldMs > now || (Number.isSafeInteger(proof?.settledMs) && proof.settledMs > now)) {
        states.future++; continue;
      }
      if (!/^[a-f0-9]{64}$/.test(String(row.digest)) || !reconciles(sale, proof, now)) {
        states.invalidProof++; continue;
      }
      const cost = deliveredCost(sale.amount, sale.currency, proof, sale.currency, sale.soldMs, null, 0);
      const totals = currencies[sale.currency] ??= { orders: 0, units: 0, paidMinor: '0', completeDelivered: 0, deliveredMinor: '0' };
      states.reconciled++;
      totals.orders++;
      totals.units += proof.quantity;
      totals.paidMinor = String(BigInt(totals.paidMinor) + BigInt(proof.paidMinor));
      if (cost.totalMinor !== null && snapshot.shipping !== 'pickup') {
        totals.completeDelivered++;
        totals.deliveredMinor = String(BigInt(totals.deliveredMinor) + BigInt(cost.totalMinor));
      }
    }
    return { asOf: now, tables: { sales, proofs }, observations, claims, settlements,
      orphanProofs: settlements - linked, states, currencies, documents: documentCounts(db, settlements, options) };
}
