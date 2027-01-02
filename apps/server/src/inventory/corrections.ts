import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { conflicts, identityOf, type Identity, type Snapshot } from './identity.js';
import { transaction } from './database.js';

export interface Correction {
  // All selected offers move together, explicitly, to one destination.
  offers: number[];
  target: number | 'split' | null;
  includeManual?: boolean;
  transfer?: { kind: 'gtin' | 'mpn'; from: number };
}

const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
function id(n: number) {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError('Invalid correction ID');
  return n;
}

function inspect(db: DatabaseSync, input: Correction) {
  if (!Array.isArray(input.offers) || !input.offers.length || input.offers.length > 100 ||
      new Set(input.offers).size !== input.offers.length ||
      (input.includeManual !== undefined && typeof input.includeManual !== 'boolean')) throw new RangeError('Invalid correction batch');
  const ids = input.offers.map(id).sort((a, b) => a - b);
  const target = input.target === null || input.target === 'split' ? input.target : id(input.target);
  const transfer = input.transfer;
  if (transfer !== undefined && (!transfer || !['gtin','mpn'].includes(transfer.kind) || target === null ||
      target === id(transfer.from))) throw new RangeError('Invalid alias transfer');
  const lookup = db.prepare(`
    SELECT o.latest, s.snapshot, d.id, d.product_id, d.reason
    FROM offers o JOIN observations s ON s.id=o.latest
    JOIN product_decisions d ON d.offer_id=o.id AND d.active=1 WHERE o.id=?`);
  const moves = ids.map(offer => {
    const row = lookup.get(offer);
    if (!row) throw new Error('Offer unavailable');
    const identity = identityOf(JSON.parse(String(row.snapshot)) as Snapshot);
    return { offer, decision: Number(row.id), latest: Number(row.latest),
      product: row.product_id == null ? null : Number(row.product_id), reason: String(row.reason), identity };
  });
  const affected = new Set(moves.flatMap(m => m.product === null ? [] : [m.product]));
  if (typeof target === 'number') affected.add(target);
  if (transfer) affected.add(transfer.from);
  const products = [...affected].sort((a, b) => a - b).map(product => {
    const row = db.prepare('SELECT identity,created_from FROM products WHERE id=?').get(product);
    if (!row) throw new Error('Missing product');
    const links = db.prepare(`SELECT id,offer_id FROM product_decisions WHERE active=1 AND product_id=?
      ORDER BY id LIMIT 10001`).all(product);
    const claims = db.prepare('SELECT id FROM product_specifications WHERE product_id=? ORDER BY id LIMIT 10001').all(product);
    const keys = db.prepare('SELECT alias FROM product_keys WHERE product_id=? ORDER BY alias LIMIT 101').all(product);
    if (links.length > 10000 || claims.length > 10000 || keys.length > 100) throw new RangeError('Correction scope too large');
    return { product, identity: JSON.parse(String(row.identity)) as Identity, origin: row.created_from, links, claims, keys };
  });
  const destination = target === 'split' ? moves[0]!.identity : products.find(p => p.product === target)?.identity;
  const blocked: string[] = [];
  const manual = moves.filter(m => m.reason.startsWith('operator_')).length;
  if (manual && !input.includeManual) blocked.push('manual_approval_required');
  if (destination && (destination.problem || moves.some(m => m.identity.problem || conflicts(destination, m.identity) ||
      !m.identity.keys.some(key => destination.keys.includes(key))))) blocked.push('conflicting_target');
  const alias = transfer && destination?.keys.find(k => transfer.kind === 'gtin' ? k.startsWith('gtin:') : k.startsWith('["mpn",'));
  if (transfer) {
    const source = products.find(p => p.product === transfer.from)!;
    if (!alias || !source.keys.some(k => k.alias === alias) ||
        !moves.every(m => m.identity.keys.includes(alias))) blocked.push('alias_conflict');
    if (source.links.some(l => !ids.includes(Number(l.offer_id)))) blocked.push('unselected_members');
  }
  const pin = digest([moves, products, target, !!input.includeManual, transfer?.kind, transfer?.from]);
  const preview = {
    pin, target, manual, blocked, affectedOffers: moves.length,
    affected: products.map(p => ({ product: p.product, activeKeys: p.keys.length,
      offers: p.links.length, heldClaims: p.claims.length })),
    offers: moves.map(({ identity, ...row }) => ({ ...row, problem: identity.problem ?? null })),
    alias: transfer ? { kind: transfer.kind, from: transfer.from } : null,
  };
  return { preview, moves, destination, alias };
}

export function previewCorrection(db: DatabaseSync, input: Correction) {
  return transaction(db, () => inspect(db, input).preview);
}
