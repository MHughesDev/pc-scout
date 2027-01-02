import type { Week } from '../../market/refresh.mjs';
import { manufacturerKey } from '../../inventory/identity.js';
import { tradeCodes } from '../../inventory/makers/identifiers.js';
import { current } from '../claims/store.js';
import { exact } from '../claims/scope.js';

export type Level = 'family' | 'chipset' | 'controller' | 'board' | 'subsystem' | 'exact' | 'model' | 'vendor';
export interface Candidate {
  source: string;
  release: string;
  id: string;
  level: Level;
  keys: string[];
  category?: string;
  revision?: string;
  sections?: string[];
  fields?: string[];
  rejected: string[];
}
export const busKey = (bus: 'pci' | 'usb', code: string) => bus + ':' + code.toLowerCase();
export const gtinKey = (gtin: string) => 'gtin:' + gtin;

export function weekly(weeks: Week[]) {
  const products = new Map<number,Candidate>();
  for (const w of [...weeks].sort((a,b) => a.week.localeCompare(b.week))) {
    for (const [id,category,,maker,mpn,upc] of w.rows) {
      const m = manufacturerKey(maker,mpn);
      const g = upc ? tradeCodes({ upc }).gtin : undefined;
      const keys = [...(m ? [m] : []), ...(g ? [gtinKey(g)] : [])];
      const prior = products.get(id);
      const rejected = new Set(prior?.rejected);
      if (prior && (prior.category !== category || JSON.stringify(prior.keys) !== JSON.stringify(keys))) {
        rejected.add('revised-identifiers');
      }
      if (mpn && !m) rejected.add('invalid-mpn');
      if (upc && !g) rejected.add('invalid-gtin');
      products.set(id, { source:'pricify', id:String(id), release:w.revision + '/' + w.week, category,
        keys:[...new Set([...(prior?.keys ?? []),...keys])], level:'model', rejected:[...rejected] });
    }
  }
  return [...products.values()];
}

// PC-83 grants a local review opportunity, never an automatic catalog link.
export function scopedParts(dir: string, now: number) {
  const ref = current(dir, now);
  if (!ref) throw Error('missing-claims');
  const { scope, claims } = ref.edition;
  const parts = new Map<string,Candidate>();
  const values = new Map<string,unknown>();
  for (const c of claims) {
    const id = JSON.stringify([c.mpn,c.revision]);
    const key = manufacturerKey(scope.maker,c.mpn);
    const part: Candidate = parts.get(id) ?? {
      id, category:scope.category, source:scope.source, release:ref.active, revision:c.revision,
      level:'exact', keys:key ? [key] : [], rejected:key && exact(c.revision) ? [] : ['invalid-scope'],
      sections:[], fields:[],
    };
    const field = JSON.stringify([id,c.field,c.qualifier]);
    if (values.has(field) && values.get(field) !== c.value && !part.rejected.includes('conflicting-fields')) {
      part.rejected.push('conflicting-fields');
    }
    values.set(field,c.value);
    if (!part.sections!.includes(c.section)) part.sections!.push(c.section);
    if (!part.fields!.includes(c.field)) part.fields!.push(c.field);
    parts.set(id,part);
  }
  return [...parts.values()];
}

export function index(rows: Candidate[]) {
  const byKey = new Map<string, Set<Candidate>>();
  const scoped = new Set<string>();
  for (const row of rows) {
    const id = JSON.stringify([row.source,row.release,row.id]);
    if (scoped.has(id)) throw Error('duplicate-source-id');
    scoped.add(id);
    for (const key of row.keys) {
      if (!byKey.has(key)) byKey.set(key,new Set());
      byKey.get(key)!.add(row);
    }
  }
  return byKey;
}
