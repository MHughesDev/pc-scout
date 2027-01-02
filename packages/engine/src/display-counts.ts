import type { Listing, ProviderRunStatus, ResultRow } from '@pc-scout/core';

/** Attribute a grouped card exactly once to its displayed primary. Every other
 * represented source contributes one grouped member, never another card. */
export function measureDisplay(statuses: Map<string, ProviderRunStatus>, unique: Iterable<Listing>, rows: ResultRow[]) {
  for (const status of statuses.values()) {
    if (!status.quality) continue;
    status.display = { unique: 0, duplicateIds: status.fetched, visible: 0, grouped: 0, omitted: status.kept };
  }
  for (const listing of unique) {
    const counts = statuses.get(listing.provider.id)?.display;
    if (counts) { counts.unique++; counts.duplicateIds--; }
  }
  for (const row of rows) {
    const primary = 'sources' in row ? row.primary : row;
    const counts = statuses.get(primary.provider.id)?.display;
    if (counts) { counts.visible++; counts.omitted--; }
    if ('sources' in row) {
      for (const member of row.sources) {
        if (member.id === primary.id) continue;
        const other = statuses.get(member.provider.id)?.display;
        if (other) { other.grouped++; other.omitted--; }
      }
    }
  }
}
