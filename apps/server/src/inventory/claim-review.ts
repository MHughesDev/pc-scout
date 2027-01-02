import type { DatabaseSync } from 'node:sqlite';
import { hardwareFields, validAttributeFilters, type PartCategory } from '@pc-scout/core';
import { current, hash } from '../components/claims/store.js';
import { exact } from '../components/claims/scope.js';
import type { Identity } from './identity.js';
import type { Specifications } from './specifications.js';

export function candidates(db: DatabaseSync, specs: Specifications, dir: string, productId: number,
  condition: string, now: number) {
  if (!Number.isSafeInteger(productId) || productId < 1 || typeof condition !== 'string' || condition.length > 96) {
    throw Error('invalid-target');
  }
  const release = current(dir, now);
  if (!release || !release.edition.scope.uses.includes('compatibility')) throw Error('permission-required');
  const { claims, scope } = release.edition;
  const row = db.prepare('SELECT identity, created_from FROM products WHERE id=?').get(productId);
  if (!row) throw Error('missing-product');
  const identity = JSON.parse(String(row.identity)) as Identity;
  const category: PartCategory = scope.category;
  if (identity.problem || identity.kind !== 'part' || identity.variant.type !== category ||
    !exact(identity.revision) || !exact(identity.mpn) || identity.manufacturer !== scope.maker.toUpperCase() ||
    !identity.keys.includes(JSON.stringify(['mpn',identity.manufacturer,identity.mpn]))) throw Error('unresolved-product');
  const links = db.prepare('SELECT id FROM product_decisions WHERE product_id=? AND active=1 ORDER BY id LIMIT 10001')
    .all(productId);
  if (!links.length || links.length > 10000) throw Error('unresolved-links');
  const facts = claims.flatMap((c,index) => {
    if (c.mpn.toUpperCase() !== identity.mpn || c.revision.toUpperCase() !== identity.revision ||
        (c.qualifier && c.qualifier !== condition)) return [];
    if (!scope.fields.includes(c.field) || !scope.parts.some(p => p.mpn === c.mpn && p.revision === c.revision &&
        p.section === c.section) || !validAttributeFilters(category, { [c.field]: c.value }) ||
        c.normalizedUnit !== (hardwareFields(category)[c.field]?.unit ?? '')) throw Error('invalid-claim');
    return [{ ...c, id: index + 1, source: scope.source, license: scope.license, edition: scope.edition }];
  });
  if (!facts.length) throw Error('no-exact-evidence');
  // Legacy attestations do not have revision scope. They may veto a proposed
  // value, but cannot establish an exact manufacturer fact on their own.
  const earlier: ReturnType<Specifications['fields']> = [];
  for (;;) {
    const page = specs.fields(productId, earlier.at(-1)?.id ?? 0, 100);
    earlier.push(...page);
    if (earlier.length > 10000) throw Error('review-limit');
    if (page.length < 100) break;
  }
  const active = release.active;
  const pin = hash(JSON.stringify([productId, row, links, condition, active, earlier]));
  return { productId, category, active, pin, condition, facts, earlier };
}
