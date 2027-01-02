import type { DatabaseSync } from 'node:sqlite';
import { identityOf, manufacturerKey, type Snapshot } from '../identity.js';
import { sellerCandidate, tradeCodes } from './identifiers.js';
import { relationships, type Relationship } from './relationships.js';

// Local operator inspection. Never emit seller keys, GTINs, raw labels, titles
// or URLs. An alias candidate is a prompt for review, not a substitution.
export function preview(db: DatabaseSync, after = 0, limit = 30, registry?: readonly Relationship[]) {
  if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new RangeError('Invalid preview page');
  }
  const lookup = db.prepare('SELECT product_id FROM product_keys WHERE alias=?');
  const candidates = (keys: string[]) => [...new Set(keys.flatMap(key => {
    const row = lookup.get(key);
    return row ? [Number(row.product_id)] : [];
  }))].sort((a, b) => a - b);
  const batch = db.prepare(`
    SELECT o.id, o.provider, o.external_id, ss.marketplace, s.observed_ms, s.snapshot,
      d.id AS decision, d.product_id, d.reason, json_extract(d.evidence,'$.identity.keys') AS original
    FROM offers o JOIN observations s ON s.id=o.latest
    LEFT JOIN product_decisions d ON d.offer_id=o.id AND d.active=1
    LEFT JOIN seller_scopes ss ON ss.offer_id=o.id
    WHERE o.id>? ORDER BY o.id LIMIT ?
  `).all(after, limit);
  const local = new Map<string, number[]>();
  const rows = batch.map(row => {
    const offerId = Number(row.id);
    const data = JSON.parse(String(row.snapshot)) as Snapshot;
    const identity = identityOf(data);
    const day = new Date(Number(row.observed_ms)).toISOString().slice(0, 10);
    const codes = tradeCodes(data.identifiers);
    const previous: string[] = JSON.parse(String(row.original ?? '[]'));
    const changed = previous.length !== identity.keys.length || previous.some(key => !identity.keys.includes(key));
    const maker = data.specs.kind === 'part' && data.specs.category && data.provenance?.brand?.source === 'structured' &&
      data.specs.brand ? relationships({ day, label: data.specs.brand, category: data.specs.category,
        region: data.region, mpn: identity.mpn }, registry) : { edges: [], ambiguous: false };
    const proposed = maker.edges.flatMap(edge => {
      const key = manufacturerKey(edge.related, identity.mpn);
      return key ? [key] : [];
    });
    const exact = candidates(identity.keys), alternate = candidates(proposed);
    const manual = String(row.reason).startsWith('operator_');
    const collision = codes.conflict || maker.ambiguous ||
      new Set([...exact, ...alternate, ...(row.product_id === null ? [] : [Number(row.product_id)])]).size > 1;
    const scope = row.marketplace !== null && data.region ? {
      provider: String(row.provider), region: data.region,
      seller: row.marketplace === 1 ? String(row.external_id).split(':')[0]! : String(row.provider),
    } : undefined;
    const key = sellerCandidate(data.identifiers, scope);
    if (key) local.set(key, [...(local.get(key) ?? []), offerId]);
    return {
      offerId, decisionId: row.decision, changed, collision, invalidCodes: codes.invalid.length,
      evidence: maker.edges.map(e => [e.id, e.version]), exact, alternate,
      disposition: manual ? 'manual_preserved' : collision || changed || identity.problem || !row.product_id ||
        alternate.some(id => !exact.includes(id)) ? 'review' : 'unchanged',
    };
  });
  return {
    rows, nextAfter: rows.length < limit ? null : rows.at(-1)!.offerId,
    pageSellerCandidates: [...local.values()].filter(group => group.length > 1),
    changed: rows.filter(r => r.changed).length, collisions: rows.filter(r => r.collision).length,
    invalidCodes: rows.reduce((n, r) => n + r.invalidCodes, 0),
    reviews: rows.filter(r => r.disposition === 'review').length,
  };
}
