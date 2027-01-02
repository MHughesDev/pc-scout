import type { ComponentReference as Row } from '@pc-scout/core';
import { componentBook } from '../routes.js';
import { loadReferences } from '../snapshot.js';
import { compare, inventory } from './inventory.js';

export function measure(present: number, possible: number) {
  return { present, possible, missing: possible - present, fraction: possible ? present / possible : null };
}

// The denominator for every maker includes records with no technical evidence.
// Citation status belongs to a record, not necessarily to each of its cells.
function counts(rows: Row[], columns: string[]) {
  const cited = rows.filter(r => r.citations.length).length;
  return columns.map(key => {
    let withCitation = 0, withoutCitation = 0;
    for (const r of rows) {
      if (!Object.hasOwn(r.fields, key) || r.fields[key] == null) continue;
      if (r.citations.length) withCitation++;
      else withoutCitation++;
    }
    return { key, ...measure(withCitation + withoutCitation, rows.length),
      cited: measure(withCitation, cited), uncited: measure(withoutCitation, rows.length - cited) };
  });
}

export function fieldsByMaker(rows: Row[] = loadReferences()) {
  const { coverage } = componentBook(rows)({});
  return inventory(rows).map(group => {
    const { source, group: name } = group;
    const records = rows.filter(r => r.source === source && r.group === name);
    const { fields, hardware } = coverage.find(g => g.source === source && g.group === name)!;
    const columns = fields.map(f => f.key).sort(compare);
    const mappings = new Map(hardware.map(h => [h.from, h.key]));
    const populated = counts(records, columns).map(f => ({ ...f, mappedTo: mappings.get(f.key) ?? null }));
    return { ...group, fields: populated, unmapped: columns.filter(k => !mappings.has(k)),
      cells: measure(populated.reduce((n,f) => n + f.present, 0), columns.length * records.length),
      makers: group.makers.map(m => ({ ...m, fields: counts(records.filter(r =>
        (r.maker ?? null) === m.maker), columns) })) };
  });
}
