import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { membership } from './membership.js';
import { conflicts, identityOf, sameCatalogIdentifiers, type Identity, type Snapshot } from './identity.js';
import { comparable } from './freshness.js';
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
    SELECT o.latest, o.provider, o.external_id, s.snapshot, s.observed_ms, s.run_id, d.*
    FROM offers o JOIN observations s ON s.id=o.latest
    JOIN product_decisions d ON d.offer_id=o.id AND d.active=1 WHERE o.id=?`);
  const records: string[] = [];
  const moves = ids.map(offer => {
    const row = lookup.get(offer);
    if (!row) throw new Error('Offer unavailable');
    records.push(digest(row));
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
    const links = membership(db, product);
    const claims = createHash('sha256');
    let claimCount = 0;
    for (const claim of db.prepare('SELECT * FROM product_specifications WHERE product_id=? ORDER BY id LIMIT 10001').iterate(product)) {
      claims.update(JSON.stringify(claim)).update('\n');
      claimCount++;
    }
    const keys = db.prepare('SELECT alias FROM product_keys WHERE product_id=? ORDER BY alias LIMIT 101').all(product);
    if (links.offers.length > 10000 || claimCount > 10000 || keys.length > 100) throw new RangeError('Correction scope too large');
    return { product, identity: JSON.parse(String(row.identity)) as Identity, origin: row.created_from,
      links, claims: claims.digest('hex'), claimCount, keys };
  });
  const destination = target === 'split' ? moves[0]!.identity : products.find(p => p.product === target)?.identity;
  const blocked: string[] = [];
  const manual = moves.filter(m => m.reason.startsWith('operator_')).length;
  if (manual && !input.includeManual) blocked.push('manual_approval_required');
  if (destination && (destination.problem || moves.some(m => m.identity.problem || conflicts(destination, m.identity) ||
      !sameCatalogIdentifiers(destination, m.identity)))) blocked.push('conflicting_target');
  const alias = transfer && destination?.keys.find(k => transfer.kind === 'gtin' ? k.startsWith('gtin:') : k.startsWith('["mpn",'));
  if (transfer) {
    const source = products.find(p => p.product === transfer.from)!;
    if (!alias || !source.keys.some(k => k.alias === alias) ||
        !moves.every(m => m.identity.keys.includes(alias))) blocked.push('alias_conflict');
    if (source.links.offers.some(offer => !ids.includes(offer))) blocked.push('unselected_members');
  }
  const watches = moves.map(move => {
    const latest = db.prepare('SELECT snapshot FROM observations WHERE id=?').get(move.latest)!;
    const current = JSON.parse(String(latest.snapshot)) as Snapshot;
    const slots = db.prepare(`SELECT w.search_id, w.sample_id, prior.snapshot
      FROM alert_watch w LEFT JOIN observations prior ON prior.id=w.sample_id
      WHERE w.offer_id=? ORDER BY w.search_id LIMIT 1001`).all(move.offer);
    if (slots.length > 1000) throw new RangeError('Too many watches');
    return { offer: move.offer, decisions: slots.map(w => {
      const prior = w.snapshot ? JSON.parse(String(w.snapshot)) as Snapshot : undefined;
      const reset = !!prior && (!comparable(current, prior) || conflicts(move.identity, identityOf(prior)));
      return { search: String(w.search_id), sample: w.sample_id, reset };
    }) };
  });
  const pin = digest([moves, records, products, watches, target, !!input.includeManual, transfer?.kind, transfer?.from]);
  const preview = {
    pin, target, manual, blocked, affectedOffers: moves.length,
    impact: {
      changedComparisons: moves.filter(m => m.product !== target).length,
      referencesHeld: moves.filter(m => ['checked_gtin', 'manufacturer_mpn'].includes(m.reason)).length,
      watched: watches.reduce((n, w) => n + w.decisions.length, 0),
      resetBaselines: watches.reduce((n, w) => n + w.decisions.filter(d => d.reset).length, 0),
    },
    affected: products.map(p => ({ product: p.product, activeKeys: p.keys.length,
      offers: p.links.offers.length, heldClaims: p.claimCount })),
    offers: moves.map(({ identity, ...row }) => ({ ...row, problem: identity.problem ?? null })),
    alias: transfer ? { kind: transfer.kind, from: transfer.from } : null,
  };
  return { preview, moves, destination, alias, watches };
}

export function previewCorrection(db: DatabaseSync, input: Correction) {
  return transaction(db, () => inspect(db, input).preview);
}

import { nextId } from './local-ids.js';

/** Append decisions and transfer at most one explicitly approved global key.
 * A stale or replayed preview is rejected before writing any row. */
export function applyCorrection(db: DatabaseSync, input: Correction, approved: string) {
  return transaction(db, () => {
    const { preview, moves, destination, alias, watches } = inspect(db, input);
    if (preview.pin !== approved) throw new Error('Stale correction');
    if (preview.blocked.length) throw new Error('Blocked correction');
    const now = Date.now();
    const product = preview.target === 'split'
      ? Number(db.prepare(`INSERT INTO products(id,created_from,identity) VALUES(${nextId('products')},?,?)`)
        .run(moves[0]!.latest, JSON.stringify(destination)).lastInsertRowid)
      : preview.target;
    if (alias && preview.alias && product !== null) {
      const result = db.prepare('UPDATE product_keys SET product_id=? WHERE alias=? AND product_id=?')
        .run(product, alias, preview.alias.from);
      if (result.changes !== 1) throw new Error('Changed alias');
    }
    const prior = db.prepare('UPDATE product_decisions SET active=0 WHERE id=? AND offer_id=? AND active=1');
    const append = db.prepare(`INSERT INTO product_decisions
      (id,offer_id,observation_id,product_id,reason,evidence,decided_ms,active)
      VALUES(${nextId('product_decisions')},?,?,?,?,?,?,1)`);
    const decisions = moves.map(m => {
      if (prior.run(m.decision, m.offer).changes !== 1) throw new Error('Changed decision');
      const evidence = { identity: m.identity, candidates: product === null ? [] : [product],
        correction: { pin: approved, previous: m.decision, alias: preview.alias } };
      const decision = Number(append.run(m.offer, m.latest, product,
        product === null ? 'operator_removed' : 'operator_linked', JSON.stringify(evidence), now).lastInsertRowid);
      return { offer: m.offer, previous: m.decision, decision };
    });
    const affected = new Set(preview.affected.map(p => p.product));
    if (product !== null) affected.add(product);
    const after = [...affected].map(product => ({
      product,
      activeKeys: Number(db.prepare('SELECT count(*) AS n FROM product_keys WHERE product_id=?').get(product)!.n),
      offers: Number(db.prepare('SELECT count(*) AS n FROM product_decisions WHERE product_id=? AND active=1').get(product)!.n),
    }));
    // Keep the watch and its seen flag. Only a variant or term disagreement
    // invalidates a previous price comparison. Never emit an alert on a correction.
    const clear = db.prepare('UPDATE alert_watch SET sample_id=NULL WHERE offer_id=? AND search_id=? AND sample_id=?');
    for (const w of watches) for (const d of w.decisions) {
      if (d.reset) clear.run(w.offer, d.search, d.sample!);
    }
    return { product, decisions, after, impact: preview.impact };
  });
}

/** Decision order, not wall-clock order. Several writes may share a millisecond.
 * Erasure intentionally removes the ability to reconstruct deleted decisions. */
export function decisionAt(db: DatabaseSync, offer: number, through: number) {
  const row = db.prepare(`SELECT id,product_id,observation_id,reason,decided_ms,
    json_extract(evidence,'$.correction.previous') AS previous,
    json_extract(evidence,'$.correction.alias.kind') AS keyKind,
    json_extract(evidence,'$.correction.alias.from') AS keyFrom
    FROM product_decisions WHERE offer_id=? AND id<=? ORDER BY id DESC LIMIT 1`).get(id(offer), id(through));
  return row ?? null;
}
