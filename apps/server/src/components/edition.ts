import { isDeepStrictEqual } from 'node:util';
import type { ComponentReference as Row, ReferenceSource } from '@pc-scout/core';
import { bundled, check, digest, readEdition, releases, sources, validate } from './snapshot.js';

function schema(rows: Row[]) {
  const columns = new Set<string>();
  for (const row of rows) for (const [name, value] of Object.entries(row.fields)) {
    const type = Array.isArray(value) ? 'array:' + [...new Set(value.map(v => typeof v))].sort() : typeof value;
    columns.add(name + ':' + type);
  }
  return [...columns].sort();
}

/** Identity is scoped to a publisher and group. Metadata-only changes still
 * revise records but cannot increase the technical field count. */
export function compareEdition(source: ReferenceSource, before: Row[], after: Row[]) {
  validate(source, before);
  validate(source, after);
  const totals = { added: 0, removed: 0, revised: 0, unchanged: 0 };
  const cells = { added: 0, removed: 0, revised: 0, unchanged: 0 };
  const groups = releases[source].groups.map(group => {
    const inGroup = (rows: Row[]) => new Map(rows.filter(r => r.group === group).map(r => [r.id, r]));
    const old = inGroup(before), next = inGroup(after);
    const shape = schema([...old.values()]);
    const drift = schema([...next.values()]).filter(key => !shape.includes(key));
    const added: string[] = [], removed: string[] = [], revised: string[] = [];
    let unchanged = 0;
    const counters = new Map<string, typeof cells>();
    for (const id of [...new Set([...old.keys(), ...next.keys()])].sort()) {
      const a = old.get(id), b = next.get(id);
      if (!a) added.push(id);
      else if (!b) removed.push(id);
      else if (!isDeepStrictEqual(a, b)) revised.push(id);
      else unchanged++;
      const left = a?.fields ?? {}, right = b?.fields ?? {};
      for (const field of new Set([...Object.keys(left), ...Object.keys(right)])) {
        const status = !Object.hasOwn(left, field) ? 'added' : !Object.hasOwn(right, field) ? 'removed' :
          isDeepStrictEqual(left[field], right[field]) ? 'unchanged' : 'revised';
        if (!counters.has(field)) counters.set(field, { added: 0, removed: 0, revised: 0, unchanged: 0 });
        counters.get(field)![status]++;
        cells[status]++;
      }
    }
    totals.added += added.length;
    totals.removed += removed.length;
    totals.revised += revised.length;
    totals.unchanged += unchanged;
    const fields = [...counters.keys()].sort().map(key => ({ key, ...counters.get(key)! }));
    return { group, drift, added, removed, revised, unchanged, fields,
      compatible: next.size > 0 && !drift.length, identical: !(added.length + removed.length + revised.length) };
  });
  return { source, totals, cells, groups, compatible: groups.every(g => g.compatible),
    unchangedGroups: groups.filter(g => g.identical).length };
}

export function preview(root: string) {
  const editions = sources.map(source => {
    const current = readEdition(bundled, source);
    const candidate = readEdition(root, source, false);
    const delta = compareEdition(source, current.rows, candidate.rows);
    check(current.pin.commit === candidate.pin.commit ||
      Date.parse(current.pin.committed) < Date.parse(candidate.pin.committed), 'older or unordered edition');
    return { prior: current.pin, next: candidate.pin, chunks: candidate.chunks, ...delta };
  });
  const report = { schema: 1, editions };
  return { ...report, reviewDigest: digest(Buffer.from(JSON.stringify(report))) };
}
