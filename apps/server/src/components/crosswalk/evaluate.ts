import { manufacturerKey } from '../../inventory/identity.js';
import { tradeCodes } from '../../inventory/makers/identifiers.js';
import { compare } from '../audit/inventory.js';
import { exact } from '../claims/scope.js';
import { gtinKey, index, type Candidate } from './index.js';

export type Query = { key?: string; maker?: string; mpn?: string; revision?: string; category?: string;
  gtin?: string; source?: string; offset?: number };

const categories: Record<string,string> = { mobo:'motherboard',ram:'memory',hdd:'storage',ssd:'storage' };
export function evaluate(rows: Candidate[], q: Query = {}) {
  const keys = index(rows);
  const offset = q.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) throw Error('invalid-offset');
  const mpn = manufacturerKey(q.maker,q.mpn);
  const gtin = tradeCodes({gtin:q.gtin}).gtin;
  if ((q.gtin !== undefined && !gtin) || ((q.maker !== undefined || q.mpn !== undefined) && !mpn)) {
    throw Error('invalid-identifier');
  }
  const required = [q.key,mpn,gtin && gtinKey(gtin)].filter((v): v is string => v !== undefined);
  const subset = required.length ? [...new Set(required.flatMap(k => [...(keys.get(k) ?? [])]))] : rows;
  function assessment(r: Candidate) {
    const reasons = new Set(r.rejected);
    if (r.level !== 'exact') reasons.add('reference-only-' + r.level);
    if (r.level === 'exact' && (!exact(r.revision) || !r.category || !r.keys.some(k => k.startsWith('["mpn",')))) {
      reasons.add('incomplete-variant');
    }
    if (q.category && q.category !== r.category) reasons.add('wrong-category');
    if (q.revision && q.revision !== r.revision) reasons.add('wrong-revision');
    if (required.some(k => !r.keys.includes(k))) reasons.add('missing-corroboration');
    for (const key of r.keys) {
      const matches = [...keys.get(key)!];
      if (key.startsWith('gtin:') && matches.length > 1) reasons.add('shared-gtin');
      if (key.startsWith('["mpn",')) {
        const variants = matches.filter(m => m.level === 'exact');
        if (variants.length > 1 && (!q.revision || variants.filter(v => v.revision === q.revision).length !== 1)) {
          reasons.add('ambiguous-variant');
        }
        const reference = matches.filter(m => m.source === 'pricify');
        if (reference.length > 1 || reference.some(m => m.rejected.length ||
          m.keys.some(k => k.startsWith('gtin:') && keys.get(k)!.size > 1))) reasons.add('ambiguous-reference');
        if (reference.some(m => m.category && (categories[m.category] ?? m.category) !== r.category) &&
            r.level === 'exact') reasons.add('conflicting-model-category');
      }
    }
    if (required.length && r.level === 'exact' && (!mpn || !q.revision || !q.category)) reasons.add('incomplete-query');
    return { ...r, eligible: !reasons.size, reasons:[...reasons].sort(compare) };
  }
  const items = subset.filter(r => q.source === undefined || r.source === q.source).map(assessment)
    .sort((a,b) => compare(a.source,b.source) || compare(a.release,b.release) || compare(a.id,b.id));
  const groups = new Map<string,{ source:string; release:string; records:number; eligible:number;
    withheld:number; levels: Record<string,number> }>();
  for (const r of items) {
    const k = JSON.stringify([r.source,r.release]);
    if (!groups.has(k)) groups.set(k,{source:r.source,release:r.release,records:0,eligible:0,withheld:0,levels:{}});
    const group = groups.get(k)!;
    group.records++;
    group.levels[r.level] = (group.levels[r.level] ?? 0) + 1;
    if (r.eligible) group.eligible++;
    else group.withheld++;
  }
  return { total:items.length, releases:[...groups.values()], items:items.slice(offset,offset+25),
    nextOffset:offset + 25 < items.length ? offset+25 : null };
}
