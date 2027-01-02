import { hardwareFields, validAttributeFilters } from '@pc-scout/core';
import { assertScope, literal, partKey, type Part, type Scope } from './scope.js';

export const header = 'mpn\trevision\tsection\tfield\tvalue\tunit\tqualifier';
export interface Claim extends Part {
  field: string;
  raw: string;
  unit: string;
  value: number | string | boolean;
  normalizedUnit: string;
  qualifier: string;
}

export interface Edition {
  parser: 'pc-83.v1';
  scope: Scope;
  claims: Claim[];
}

export function claimKey(c: Claim) {
  return JSON.stringify([partKey(c), c.field, c.qualifier]);
}
function parse(scope: Scope, parts: Set<string>, line: string): Claim | string {
  const cells = line.split('\t');
  if (cells.length !== 7 || cells.some(v => v && !literal(v, 96))) return 'malformed';
  const [mpn,revision,section,field,raw,unit,qualifier] = cells as [string,string,string,string,string,string,string];
  if (!parts.has(partKey({ mpn, revision, section }))) return 'wrong-part-or-section';
  if (!scope.fields.includes(field)) return 'unapproved-field';
  const spec = hardwareFields(scope.category)[field]!;
  const normalizedUnit = spec.unit ?? '';
  const scale = unit === normalizedUnit ? 1 :
    unit === 'mV' && normalizedUnit === 'V' ? 0.001 :
    unit === 'cm' && normalizedUnit === 'mm' ? 10 :
    unit === 'GHz' && normalizedUnit === 'MHz' ? 1000 : 0;
  if (!scale || (spec.kind !== 'number' && unit)) return 'unit-mismatch';
  let value: Claim['value'] = raw;
  if (spec.kind === 'number') {
    if (!/^\d{1,9}(?:\.\d{1,6})?$/.test(raw)) return 'invalid-number';
    value = Number(raw + (scale === 1 ? '' : 'e' + Math.log10(scale)));
  }
  if (spec.kind === 'boolean') {
    if (raw !== 'true' && raw !== 'false') return 'invalid-boolean';
    value = raw === 'true';
  }
  if (!validAttributeFilters(scope.category, { [field]: value })) return 'invalid-value';
  return { mpn, revision, section, field, raw, unit, qualifier, value, normalizedUnit };
}

// One tabular record represents one field. Withhold every competing value for
// the same scoped fact, even when the first occurrence looked usable.
export function stage(scope: Scope, tsv: string, now: number, prior?: Edition) {
  assertScope(scope, now);
  if (prior && (prior.scope.source !== scope.source || prior.scope.maker !== scope.maker ||
      prior.scope.category !== scope.category)) throw Error('wrong-publication-scope');
  const allowedKeys = new Set(['maker','source','edition','attribution','license','category','approvedMs',
    'expiresMs','observedMs','verifiedMs','uses','fields','parts']);
  if (Object.keys(scope).some(k => !allowedKeys.has(k)) ||
    scope.parts.some(p => Object.keys(p).some(k => !['mpn','revision','section'].includes(k)))) {
    throw Error('unexpected-scope-field');
  }
  if (Buffer.byteLength(tsv) > 2_000_000) throw Error('input-too-large');
  const lines = tsv.replace(/\r?\n$/, '').split(/\r?\n/);
  if (lines.shift() !== header || !lines.length || lines.length > 10000) throw Error('invalid-table');
  const allowed = new Set(scope.parts.map(partKey));
  const byKey = new Map<string, { row: number; claim: Claim }[]>();
  const issues: { row: number; reason: string }[] = [];
  const claims: Claim[] = [];
  const totals = { input: lines.length, accepted: 0, duplicate: 0, rejected: 0, deferred: 0,
    new: 0, changed: 0, unchanged: 0 };
  for (const [i,line] of lines.entries()) {
    const result = parse(scope, allowed, line);
    if (typeof result === 'string') {
      issues.push({ row: i+2, reason: result });
      totals.rejected++;
      continue;
    }
    const key = claimKey(result);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push({ row: i+2, claim: result });
  }
  const previous = new Map((prior?.claims ?? []).map(c => [claimKey(c), c]));
  for (const [key,items] of [...byKey].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)) {
    const first = items[0]!.claim;
    if (items.some(i => i.claim.raw !== first.raw || i.claim.unit !== first.unit)) {
      totals.deferred += items.length;
      for (const i of items) issues.push({ row: i.row, reason: 'conflict' });
      continue;
    }
    for (const i of items.slice(1)) {
      totals.duplicate++;
      issues.push({ row: i.row, reason: 'duplicate' });
    }
    claims.push(first);
    totals.accepted++;
    const old = previous.get(key);
    if (!old) totals.new++;
    else if (old.raw === first.raw && old.unit === first.unit) totals.unchanged++;
    else totals.changed++;
  }
  const edition: Edition = { parser: 'pc-83.v1', scope, claims };
  return { edition, totals, issues: issues.sort((a,b) => a.row-b.row),
    acceptedByField: Object.fromEntries(scope.fields.map(f => [f, claims.filter(c => c.field === f).length])),
    removed: [...previous.keys()].filter(k => !byKey.has(k)).length };
}
