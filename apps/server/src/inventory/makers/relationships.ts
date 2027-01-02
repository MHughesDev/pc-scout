import type { PartCategory } from '@pc-scout/core';

export interface Relationship {
  id: string;
  version: number;
  kind: 'brand' | 'rename' | 'oem';
  label: string;
  related: string;
  categories: readonly PartCategory[];
  region?: string;
  mpn?: string;
  from: string;
  until: string;
  source: string;
}

// A dated review aid only. No inferred ownership of a particular device,
// no reverse edges, no transitive expansion and no automatic substitution.
export const published: readonly Relationship[] = [
  {
    id: 'kingston-fury', version: 1, kind: 'brand', label: 'Kingston FURY', related: 'Kingston',
    categories: ['memory', 'storage'], from: '2021-06-01', until: '2027-01-01',
    source: 'https://www.kingston.com/en/company/press/article/63132',
  },
  {
    id: 'crucial-micron', version: 1, kind: 'brand', label: 'Crucial', related: 'Micron',
    categories: ['memory', 'storage'], from: '2025-12-03', until: '2026-01-31',
    source: 'https://investors.micron.com/news/press-release/2025/Micron-Announces-Exit-from-Crucial-Consumer-Business-12-03-2025/default.aspx',
  },
];

export function normalizeLabel(input: unknown) {
  if (typeof input !== 'string' || input.length > 128) return;
  const value = input.trim().normalize('NFC').replace(/ +/g, ' ');
  if (value.length < 2 || !/^[\p{L}\p{N}\p{M} .!+#_()/&-]+$/u.test(value)) return;
  // Do not collapse letters with expanding case conversions (e.g. ß and SS).
  return value.replace(/[a-z]/g, c => c.toUpperCase());
}

function date(value: string) {
  return /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}

export function relationships(input: { label: string; day: string; category: PartCategory; region?: string; mpn?: string },
    registry = published) {
  if (!date(input.day) || registry.length > 1000) throw new RangeError('Invalid registry query');
  const seen = new Set<string>();
  const edges = registry.filter(edge => {
    const source = new URL(edge.source);
    if (!/^[a-z0-9-]{1,80}$/.test(edge.id) || !Number.isSafeInteger(edge.version) || edge.version < 1 ||
        !['brand', 'oem', 'rename'].includes(edge.kind) || source.protocol !== 'https:' ||
        source.username || source.password || source.search || source.hash || !date(edge.from) ||
        !date(edge.until) || edge.until < edge.from || !normalizeLabel(edge.label) || !normalizeLabel(edge.related) ||
        !edge.categories.length || (edge.kind === 'oem' && !edge.mpn) ||
        (edge.mpn !== undefined && !normalizeLabel(edge.mpn)) || seen.has(edge.id + '/' + edge.version)) {
      throw new RangeError('Invalid maker evidence');
    }
    seen.add(edge.id + '/' + edge.version);
    return input.day >= edge.from && input.day <= edge.until && edge.categories.includes(input.category) &&
      normalizeLabel(input.label) === normalizeLabel(edge.label) &&
      (!edge.region || input.region === edge.region) && (!edge.mpn || normalizeLabel(input.mpn) === normalizeLabel(edge.mpn));
  });
  const ambiguous = new Set(edges.map(e => normalizeLabel(e.related))).size > 1;
  return { edges, ambiguous };
}
