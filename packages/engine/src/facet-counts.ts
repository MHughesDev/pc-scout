import { hardwareFields, type Listing } from '@pc-scout/core';

/** Live facet counts for the left panel (e.g. "RTX 4070 (38)"). */
export function computeFacetCounts(listings: Listing[]): Record<string, Record<string, number>> {
  const counts: Record<string, Record<string, number>> = {
    condition: {}, gpuSeries: {}, cpuFamily: {}, systemType: {}, category: {}, provider: {},
  };
  const bump = (facet: string, key: string | undefined) => {
    if (!key) return;
    counts[facet]![key] = (counts[facet]![key] ?? 0) + 1;
  };
  for (const l of listings) {
    bump('condition', l.condition);
    bump('provider', l.provider.name);
    if (l.kind === 'pc' && l.specs.kind === 'pc') {
      bump('systemType', l.specs.systemType);
      bump('gpuSeries', l.specs.gpu?.series);
      bump('cpuFamily', l.specs.cpu?.family);
    } else if (l.specs.kind === 'part') {
      bump('category', l.specs.category);
      const part = l.specs;
      if (part.category) {
        // Fixed-cardinality counters. Never emit product identifiers as buckets.
        for (const field of Object.keys(hardwareFields(part.category))) {
          const key = 'hardware.' + part.category + '.' + field;
          counts[key] ??= { structured: 0, title: 0, description: 0, unknown: 0, conflict: 0 };
          const source = l.provenance?.[field]?.source;
          bump(key, part.attributeConflicts?.includes(field) ? 'conflict'
            : part.attributes?.[field] === undefined || !source || source === 'inferred' ? 'unknown' : source);
        }
      }
      bump('gpuSeries', l.specs.gpu?.series);
      bump('cpuFamily', l.specs.cpu?.family);
    }
  }
  return counts;
}
