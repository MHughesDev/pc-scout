/** An offline index of names only. No I/O, SKU association or support inference. */
export const PCI_IDS_PROJECT = {
  source: 'https://pci-ids.ucw.cz/v2.2/pci.ids',
  license: 'GPL-2.0-or-later OR BSD-3-Clause',
} as const;

export interface PciIdsOrigin {
  source: string;
  license: string;
  /** UTC retrieval time supplied by the collector, distinct from the file version. */
  retrievedAt: string;
}

export interface PciName {
  readonly kind: 'vendor' | 'device' | 'subsystem' | 'generic_subsystem';
  readonly id: string;
  readonly name: string;
  readonly line: number;
}

export interface PciIdsIndex {
  readonly provenance: Readonly<PciIdsOrigin & { version: string }>;
  /** null permanently marks conflicting names within this snapshot. */
  readonly records: ReadonlyMap<string, PciName | null>;
  readonly conflicts: number;
}

export type PciLookup = { provenance: PciIdsIndex['provenance'] } & (
  | { status: 'matched'; entry: PciName }
  | { status: 'ambiguous' | 'unknown' | 'malformed' }
);

const maxCharacters = 8 * 1024 * 1024;
const maxLines = 150_000;
const maxLineLength = 1024;

function validDate(date: string) {
  return Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date.slice(0, 10));
}

/** Parse an uncompressed, versioned pci.ids snapshot, failing closed on broken hierarchy. */
export function parsePciIds(text: string, origin: PciIdsOrigin): PciIdsIndex {
  if (typeof text !== 'string' || text.length > maxCharacters) throw new RangeError('Invalid pci.ids snapshot size');
  if (!origin || ![origin.source, origin.license, origin.retrievedAt].every(v =>
    typeof v === 'string' && v.length <= 512 && v.trim() && !/[\u0000-\u001f\u007f]/.test(v))
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(origin.retrievedAt)
    || !validDate(origin.retrievedAt)) throw new Error('Invalid pci.ids provenance');

  const records = new Map<string, PciName | null>();
  let version: string | undefined;
  let vendor = '';
  let device = '';
  let generic = '';
  let skip = false;
  let conflicts = 0;
  let line = 0;

  function add(kind: PciName['kind'], id: string, name: string) {
    const prior = records.get(id);
    if (prior === undefined) records.set(id, Object.freeze({ kind, id, name, line }));
    else if (prior && prior.name !== name) {
      records.set(id, null);
      conflicts++;
    }
  }

  // Scan incrementally so a string of empty lines cannot allocate a huge split array.
  for (let start = 0; start < text.length;) {
    const end = text.indexOf('\n', start);
    const raw = text.slice(start, end === -1 ? text.length : end).replace(/\r$/, '');
    start = end === -1 ? text.length : end + 1;
    if (++line > maxLines || raw.length > maxLineLength) throw new RangeError('pci.ids line limit exceeded');
    if (!raw.trim()) continue;
    if (raw.startsWith('#')) {
      if (/^#\s*Version:/i.test(raw)) {
        const date = raw.match(/^#\s*Version:\s*(\d{4}\.\d{2}\.\d{2})\s*$/i)?.[1];
        if (version || !date || !validDate(date.replaceAll('.', '-'))) throw new Error('Invalid pci.ids version');
        version = date;
      }
      continue;
    }
    if (!version) throw new Error('Missing pci.ids version header');
    const invalid = () => new Error('Malformed pci.ids entry on line ' + line);
    if (/[\u0000-\u0008\u000a-\u001f\u007f]/.test(raw)) throw invalid();

    if (!raw.startsWith('\t')) {
      vendor = device = generic = '';
      // A class or an extension block has its own indentation domain.
      skip = /^[A-Za-z] /.test(raw) && !raw.startsWith('S ');
      if (skip) continue;
      const shared = raw.match(/^S ([\da-f]{4}) *$/i);
      if (shared) {
        generic = shared[1]!.toLowerCase();
        if (!records.has(generic)) throw invalid();
        continue;
      }
      const row = raw.match(/^([\da-f]{4}) +(\S.*)$/i);
      if (!row) throw invalid();
      vendor = row[1]!.toLowerCase();
      add('vendor', vendor, row[2]!.trimEnd());
      continue;
    }
    if (skip) continue;
    if (raw.startsWith('\t\t')) {
      const row = raw.match(/^\t\t([\da-f]{4}) ([\da-f]{4}) +(\S.*)$/i);
      if (!device || !row) throw invalid();
      add('subsystem', device + ':' + row[1]!.toLowerCase() + ':' + row[2]!.toLowerCase(), row[3]!.trimEnd());
    } else {
      const row = raw.match(/^\t([\da-f]{4}) +(\S.*)$/i);
      if (!row || (!vendor && !generic)) throw invalid();
      const code = row[1]!.toLowerCase();
      const name = row[2]!.trimEnd();
      if (generic) add('generic_subsystem', 's:' + generic + ':' + code, name);
      else {
        device = vendor + ':' + code;
        add('device', device, name);
      }
    }
  }
  if (!version || !records.size) throw new Error('Incomplete pci.ids snapshot');
  const { source, license, retrievedAt } = origin;
  return { provenance: Object.freeze({ source, license, retrievedAt, version }), records, conflicts };
}

/** Exact hex tuples in pci.ids order. Do not fall back to a less specific name. */
export function lookupPciId(index: PciIdsIndex, raw: string): PciLookup {
  const { records, provenance } = index;
  if (typeof raw !== 'string' || raw.length > 19
    || !/^(?:[\da-f]{4}(?::[\da-f]{4}(?::[\da-f]{4}:[\da-f]{4})?)?|s:[\da-f]{4}:[\da-f]{4})$/i.test(raw)) {
    return { status: 'malformed', provenance };
  }
  const id = raw.toLowerCase();
  const entry = records.get(id);
  if (entry === undefined) return { status: 'unknown', provenance };
  if (entry === null) return { status: 'ambiguous', provenance };
  const [vendor, device, subvendor] = id.split(':');
  const parents = vendor === 's' ? [device!] : [vendor!];
  if (entry.kind === 'subsystem') parents.push(id.slice(0, 9), subvendor!);
  if (parents.some(key => records.get(key) === null)) return { status: 'ambiguous', provenance };
  if (parents.some(key => !records.has(key))) return { status: 'unknown', provenance };
  return { status: 'matched', entry, provenance };
}

export interface PciReference extends PciName {
  vendor?: PciName;
  controller?: PciName;
  subsystemVendor?: PciName;
  review: boolean;
}

export interface PciPage {
  namespace: 'PCI';
  release: PciIdsIndex['provenance'] & { project: string; credit: string; committed: string; rawSha256: string };
  coverage: Record<PciLookup['status'], number> & { keys: number; kinds: Record<PciName['kind'], number> };
  status: PciLookup['status'] | 'search';
  total: number;
  offset: number;
  items: PciReference[];
}
