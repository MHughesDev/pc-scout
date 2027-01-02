import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertScope, literal, partKey, type Scope, type Part } from '../claims/scope.js';
import { bounded, hash, locked, replace } from '../claims/store.js';

// In addition to scalar permissions, require an explicit allowlist for
// configuration columns. Scope parts are exact SKU/revision/section triples.
export interface Permission extends Scope { columns: string[] }
export interface Adapter<T extends Part> {
  parser: string;
  categories: string[];
  parse: (row: Record<string, unknown>, scope: Permission) => T | null;
  key: (row: T) => string;
}
export interface Table<T> { scope: Permission; parser: string; rows: T[] }
function permit<T extends Part>(adapter: Adapter<T>, scope: Permission, now: number) {
  assertScope(scope, now);
  if (!adapter.categories.includes(scope.category) || !scope.uses.includes('compatibility') ||
    !scope.verifiedMs || !Array.isArray(scope.columns) || !scope.columns.length || scope.columns.length > 64 ||
    scope.columns.some(k => !literal(k) || !/^[a-z][a-zA-Z0-9]*$/.test(k) || Object.hasOwn(Object.prototype,k))) {
    throw Error('unapproved-table');
  }
}

export function stageTable<T extends Part>(adapter: Adapter<T>, scope: Permission, json: string, now: number,
  previous?: Table<T>) {
  permit(adapter, scope, now);
  if (Buffer.byteLength(json) > 2_000_000) throw Error('oversize-table');
  const input = JSON.parse(json);
  if (!Array.isArray(input) || !input.length || input.length > 5000) throw Error('invalid-table');
  const allowed = new Set(scope.parts.map(partKey));
  const grouped = new Map<string, { n: number; row: T }[]>();
  const issues: { n: number; reason: string }[] = [];
  const totals = { input: input.length, accepted: 0, duplicate: 0, rejected: 0, deferred: 0,
    new: 0, changed: 0, unchanged: 0, fields: 0 };
  const prior = new Map((previous?.rows ?? []).map(r => [adapter.key(r), r]));
  for (const [i, item] of input.entries()) {
    const n = i + 1;
    const row = item && typeof item === 'object' && !Array.isArray(item) &&
      Object.keys(item).every(k => scope.columns.includes(k)) && allowed.has(partKey(item))
      ? adapter.parse(item, scope) : null;
    if (!row) { totals.rejected++; issues.push({ n, reason: 'invalid-or-unapproved' }); continue; }
    const key = adapter.key(row);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push({ n, row });
  }
  const rows: T[] = [];
  for (const key of [...grouped.keys()].sort()) {
    const group = grouped.get(key)!;
    const first = group[0]!.row;
    if (group.some(r => !isDeepStrictEqual(r.row, first))) {
      totals.deferred += group.length;
      for (const { n } of group) issues.push({ n, reason: 'conflicting-row' });
      continue;
    }
    for (const { n } of group.slice(1)) { totals.duplicate++; issues.push({ n, reason: 'duplicate' }); }
    rows.push(first);
    totals.accepted++;
    totals.fields += Object.keys(first).filter(k => !['mpn','revision','section'].includes(k)).length;
    totals[!prior.has(key) ? 'new' : isDeepStrictEqual(prior.get(key), first) ? 'unchanged' : 'changed']++;
  }
  return { table: { parser: adapter.parser, scope, rows }, totals, issues };
}

// Each directory holds one private, reviewed table. Publish by replacing a
// small pointer after the immutable bytes have survived a reopened read.
export function readTable<T extends Part>(adapter: Adapter<T>, dir: string, now: number) {
  let pin: string;
  try { pin = bounded(join(dir, 'table.pin'), 64); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
  if (!/^[a-f0-9]{64}$/.test(pin)) throw Error('damaged-pin');
  const raw = bounded(join(dir, pin + '.json'), 4_000_000);
  if (hash(raw) !== pin) throw Error('damaged-table');
  const table: Table<T> = JSON.parse(raw);
  if (adapter.parser !== table.parser) throw Error('wrong-parser');
  const checked = stageTable(adapter, table.scope, JSON.stringify(table.rows), now);
  if (!isDeepStrictEqual(table, checked.table)) throw Error('invalid-table');
  return { pin, table };
}
export function importTable<T extends Part>(adapter: Adapter<T>, dir: string, scope: Permission, path: string, now: number,
  approval?: { candidate: string; active: string | null }) {
  const run = () => {
    const before = readTable(adapter, dir, now);
    if (before && (before.table.scope.source !== scope.source || before.table.scope.maker !== scope.maker ||
      before.table.scope.category !== scope.category)) throw Error('wrong-source');
    const { table, issues, totals } = stageTable(adapter, scope, bounded(path, 2_000_000), now, before?.table);
    const data = JSON.stringify(table);
    const candidate = hash(data), active = before?.pin ?? null;
    if (approval) {
      if (candidate !== approval.candidate || active !== approval.active) throw Error('stale-approval');
      if (totals.rejected || totals.deferred || !totals.accepted || Buffer.byteLength(data) > 4_000_000 ||
        Buffer.byteLength(JSON.stringify(table.rows)) > 2_000_000) throw Error('incomplete-table');
      if (active !== candidate) {
        const destination = join(dir, candidate + '.json');
        replace(destination, data);
        if (hash(bounded(destination, 4_000_000)) !== candidate) throw Error('damaged-stage');
        replace(join(dir, 'table.pin'), candidate);
      }
    }
    return { candidate, active, issues, totals };
  };
  return approval ? locked(dir, run) : run();
}
