import { loadCatalog } from '../../market/catalog/store.js';
import { identifiers } from '../../market/storage/identifiers.js';
import { loadStorage } from '../../market/storage/store.js';

/** A shared item-day proves only that the retailer item identifier agrees.
 * Neither publication supplies a matching marketplace seller and quote. */
export function compareNewegg(day: string, items: readonly (string | undefined)[], folder?: string | null) {
  const { days, ignored, omitted } = loadCatalog(folder);
  const edition = days.find(d => d.date === day);
  const known = new Set(edition?.rows.map(row => row.item));
  const resolved = new Set(items.filter((v): v is string => !!v));
  const overlaps = [...resolved].filter(v => known.has(v));
  const candidates = items.filter(v => v && known.has(v)).length;
  const unknowns = items.filter(v => !v || !edition).length;
  return { day, catalogDigest: edition?.sha256 ?? null, catalogItems: edition?.rows.length ?? null,
    excluded: edition?.excluded ?? null, ignored, omitted, rows: items.length, distinctItems: resolved.size,
    sharedItemDays: overlaps.length, candidateOfferOverlaps: candidates, unknowns,
    unmatched: items.length - candidates - unknowns, provenSellerQuotes: 0 };
}

export function compareBundledNewegg() {
  const book = loadStorage(null);
  const day = book.meta.through;
  const rows = book.rows.filter(row => row.date === day);
  const ids = identifiers(null, day, rows);
  const items = rows.filter(r => r.seller === 'Newegg').map(r => ids?.byRow.get(r)?.token);
  return compareNewegg(day, items, null);
}
