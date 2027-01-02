import type { ComponentReference as Row } from '@pc-scout/core';
import { loadReferences, releases, sources } from '../snapshot.js';

// Compare code units, never locale-dependent case folding or brand aliases.
export const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export function inventory(rows: Row[] = loadReferences()) {
  return sources.flatMap(source => releases[source].groups.map(group => {
    const records = rows.filter(r => r.source === source && r.group === group);
    const buckets = new Map<string | null, Row[]>();
    const bases = new Map<string, number>();
    for (const row of records) {
      const maker = row.maker ?? null;
      if (!buckets.has(maker)) buckets.set(maker, []);
      buckets.get(maker)!.push(row);
      if (row.base) bases.set(row.base, (bases.get(row.base) ?? 0) + 1);
    }
    const makers = [...buckets].sort(([a], [b]) => compare(a ?? '', b ?? '')).map(([maker, items]) => ({
      maker, rows: items.length, cited: items.filter(r => r.citations.length).length,
      identityOnly: items.filter(r => !Object.keys(r.fields).length).length,
      explicitVariants: items.filter(r => r.variant).length,
      distinctBases: new Set(items.flatMap(r => r.base ? [r.base] : [])).size,
    }));
    return {
      source, group, rows: records.length, missingMaker: buckets.get(null)?.length ?? 0, makers,
      bases: bases.size, rowsWithBase: records.filter(r => r.base).length,
      sharedBases: [...bases].filter(([, n]) => n > 1).sort(([a], [b]) => compare(a, b))
        .map(([id, count]) => ({ id, count })),
    };
  }));
}
