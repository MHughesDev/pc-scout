import { readFileSync } from 'node:fs';
import { hardwareFields, PART_CATEGORIES, SYSTEM_TYPES, type ComponentReference } from '@pc-scout/core';
import { digest, loadReferences, releases, sources } from '../snapshot.js';
import { compare } from './inventory.js';
import { fieldsByMaker, measure } from './fields.js';

export function gaps(rows: ComponentReference[]) {
  const groups = fieldsByMaker(rows);
  type Group = typeof groups[number];
  function summarize(items: Group[]) {
    const records = items.reduce((n,g) => n + g.rows, 0);
    const fields = items.flatMap(g => g.fields.map(({ key, missing, present, mappedTo }) =>
      ({ source: g.source, group: g.group, key, missing, present, mappedTo })));
    const possible = items.reduce((n,g) => n + g.cells.possible, 0);
    return { records, missingMaker: items.reduce((n,g) => n + g.missingMaker, 0),
      identityOnly: items.flatMap(g => g.makers).reduce((n,m) => n + m.identityOnly, 0),
      cells: measure(fields.reduce((n,f) => n + f.present, 0), possible),
      mappedCells: fields.reduce((n,f) => n + (f.mappedTo ? f.present : 0), 0),
      unmappedColumns: fields.filter(f => !f.mappedTo).length,
      gaps: fields.filter(f => f.missing).sort((a,b) => b.missing - a.missing ||
        compare(a.source,b.source) || compare(a.group,b.group) || compare(a.key,b.key)) };
  }
  const parts = PART_CATEGORIES.map(category => {
    const selected = groups.filter(g => (g.group === 'ram' ? 'memory' : g.group) === category);
    const mapped = new Set(selected.flatMap(g => g.fields.map(f => f.mappedTo)));
    return { category, ...summarize(selected),
      missingPaths: Object.keys(hardwareFields(category)).filter(k => !mapped.has(k)).sort(compare) };
  });
  const systems = SYSTEM_TYPES.map(system => ({ system, ...summarize(groups.filter(g => g.group === system)) }));
  const standards = groups.filter(g => ['chipset','soc','socket','standard'].includes(g.group))
    .map(g => ({ source: g.source, group: g.group, ...summarize([g]) }));
  return { totals: summarize(groups), parts, systems, standards, groups };
}

export function census() {
  const data = gaps(loadReferences());
  const editions = sources.map(source => ({ source, ...releases[source],
    manifestSha256: digest(readFileSync(new URL('../data/' + source + '/manifest.json', import.meta.url))) }));
  return { schema: 'pc-82.v1', editions, ...data };
}
