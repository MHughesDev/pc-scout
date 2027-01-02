import type { DatabaseSync } from 'node:sqlite';
import { hardwareFields, validAttributeFilters, type PartCategory } from '@pc-scout/core';
import { current, hash } from '../components/claims/store.js';
import { exact } from '../components/claims/scope.js';
import { manufacturerKey, type Identity } from './identity.js';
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
    !identity.keys.includes(manufacturerKey(scope.maker,identity.mpn) ?? '')) throw Error('unresolved-product');
  const links = db.prepare('SELECT id FROM product_decisions WHERE product_id=? AND active=1 ORDER BY id LIMIT 10001')
    .all(productId);
  if (!links.length || links.length > 10000) throw Error('unresolved-links');
  const facts = claims.flatMap((c,index) => {
    if (manufacturerKey(scope.maker,c.mpn) !== manufacturerKey(identity.manufacturer,identity.mpn) ||
        c.revision.toUpperCase() !== identity.revision || c.revision.length !== identity.revision.length ||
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

import { join } from 'node:path';
import { bounded, locked, replace } from '../components/claims/store.js';
import { transaction } from './database.js';
import { assessCompatibility, compatibilityTargets, type CompatibilityField } from '@pc-scout/core';

export interface Decision {
  id: number;
  at: number;
  pin: string;
  selected: number[];
  action: 'select' | 'withdraw';
  active: string;
}
export interface ReviewRequest {
  productId: number;
  condition: string;
  host: CompatibilityField[];
  asOfDecision?: number;
  change?: { token: string; selected: number[] };
}

function history(file: string): Decision[] {
  try {
    const result = JSON.parse(bounded(file, 4_000_000)) as Decision[];
    if (!Array.isArray(result) || result.some((row,i) => row.id !== i+1 ||
      !Array.isArray(row.selected) || !Number.isSafeInteger(row.at))) throw Error('invalid-history');
    return result;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
}

// Serialize the local sidecar with both claim publication and catalog corrections.
// A change only records operator intent. No attestations or product links are written.
export function review(db: DatabaseSync, specs: Specifications, dir: string, request: ReviewRequest, now: number) {
  return locked(dir, () => transaction(db, () => {
    const { productId, condition, host, change, asOfDecision } = request;
    const set = candidates(db, specs, dir, productId, condition, now);
    const targets = new Set(compatibilityTargets(set.category).map(f => f.field));
    if (!Array.isArray(host) || host.length > 128 || host.some(h => !targets.has(h.field) || h.verifiedMs > now)) {
      throw Error('invalid-host');
    }
    const file = join(dir,'review-' + hash(JSON.stringify([productId,condition])) + '.json');
    const log = history(file);
    const token = () => hash(JSON.stringify([set.pin, log.at(-1) ?? null]));
    if (change) {
      if (asOfDecision !== undefined || change.token !== token()) throw Error('stale-review');
      const selected = change.selected;
      if (!Array.isArray(selected) || selected.length > 128 || new Set(selected).size !== selected.length ||
          selected.some(id => !set.facts.some(f => f.id === id))) throw Error('invalid-selection');
      log.push({ id: log.length + 1, at: now, action: selected.length ? 'select' : 'withdraw',
        selected, pin: set.pin, active: set.active });
    }
    const decision = asOfDecision === undefined ? log.at(-1) : log.find(d => d.id === asOfDecision);
    if (asOfDecision !== undefined && (!decision || decision.pin !== set.pin)) throw Error('prior-snapshot-required');
    const stale = !!decision && decision.pin !== set.pin;
    const selected = new Set(stale ? [] : decision?.selected);
    const distinct = new Map<string, Set<unknown>>();
    for (const f of [...set.facts,...set.earlier]) {
      if (!distinct.has(f.field)) distinct.set(f.field,new Set());
      distinct.get(f.field)!.add(f.value);
    }
    const rows = set.facts.map(f => {
      const deniedMode = f.field === 'memory.profile' && ['xmp','expo'].some(mode =>
        String(f.value).toLowerCase().includes(mode) && distinct.get('memory.' + mode)?.has(false));
      const conflict = deniedMode || distinct.get(f.field)!.size > 1;
      return { ...f, selected: selected.has(f.id), conflict };
    });
    const evidence: CompatibilityField[] = rows.filter(r => r.selected).map(r => ({
      field: r.field, value: r.value, source: r.source, license: r.license,
      verifiedMs: decision!.at, confidence: 1, conflict: r.conflict,
      review: { decision: decision!.id, edition: r.edition, section: r.section, qualifier: r.qualifier, unit: r.normalizedUnit },
    }));
    const report = assessCompatibility(set.category, [...host,...evidence]);
    const checks = report.checks.map(check => ({
      ...check, alternatives: [
        ...rows.filter(r => !r.selected && check.fields.includes(r.field)),
        ...set.earlier.filter(r => check.fields.includes(r.field)),
      ],
    }));
    if (change) {
      const data = JSON.stringify(log);
      if (Buffer.byteLength(data) > 4_000_000) throw Error('history-limit');
      replace(file,data);
    }
    return { productId, condition, token:token(), decision, stale, history:log,
      rows, report: { ...report, checks }, conflicts: rows.filter(r => r.conflict).length,
      withdrawn: log.filter(d => d.action === 'withdraw').length };
  }));
}
