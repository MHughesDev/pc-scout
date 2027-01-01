/** Names are valid only within this USB edition and namespace. */
export interface UsbName {
  readonly kind: 'vendor' | 'device';
  readonly id: string;
  readonly name: string;
  readonly line: number;
}
export interface UsbIndex {
  readonly namespace: 'USB';
  readonly version: string;
  readonly records: ReadonlyMap<string, UsbName | null>;
  readonly duplicates: number;
  readonly conflicts: number;
}

export type UsbLookup = { status: 'matched'; entry: UsbName } |
  { status: 'ambiguous' | 'unknown' | 'malformed' };

/** Accept a complete VID/PID section or stop at the USB class boundary.
 * A second name for the same key quarantines every occurrence. */
export function parseUsbIds(text: string): UsbIndex {
  if (typeof text !== 'string' || text.length > 2 * 1024 * 1024) throw new Error('Invalid USB input');
  const lines = text.split('\n', 60001);
  if (lines.length > 60000) throw new Error('USB line limit exceeded');
  const records = new Map<string, UsbName | null>();
  let vendor = '', version = '', conflicts = 0, duplicates = 0;
  for (const [i, raw] of lines.entries()) {
    const line = raw.replace(/\r$/, '');
    if (line.length > 512 || /[\x00-\x08\x0a-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufffd]/u.test(line)) {
      throw new Error('Invalid USB text');
    }
    if (!line.trim()) continue;
    if (line.startsWith('#')) {
      if (/^#\s*Version:/i.test(line)) {
        const date = /^#\s*Version:\s*(\d{4}\.\d\d\.\d\d)\s*$/i.exec(line)?.[1];
        const iso = date?.replaceAll('.', '-');
        if (version || records.size || !date || !iso || !Number.isFinite(Date.parse(iso))
          || new Date(iso).toISOString().slice(0, 10) !== iso) throw new Error('Invalid USB version');
        version = date;
      }
      continue;
    }
    if (/^C 00 /.test(line)) break;
    const row = /^(\t?)([0-9a-f]{4}) +(\S.*)$/i.exec(line);
    if (!version || !row || row[1] && !vendor) throw new Error('Malformed USB hierarchy on line ' + (i + 1));
    const kind = row[1] ? 'device' : 'vendor';
    const code = row[2]!.toLowerCase();
    const name = row[3]!.trimEnd();
    if (kind === 'vendor') vendor = code;
    const id = kind === 'vendor' ? vendor : vendor + ':' + code;
    const prior = records.get(id);
    if (prior === undefined) records.set(id, Object.freeze({ id, kind, name, line: i + 1 }));
    else if (prior && prior.name === name) duplicates++;
    else if (prior) {
      records.set(id, null);
      conflicts++;
    }
  }
  if (!version || !records.size) throw new Error('Empty USB index');
  return { namespace: 'USB', version, records, conflicts, duplicates };
}

export function lookupUsbId(index: UsbIndex, value: string): UsbLookup {
  if (index.namespace !== 'USB' || typeof value !== 'string' || !/^[0-9a-f]{4}(?::[0-9a-f]{4})?$/i.test(value)) {
    return { status: 'malformed' };
  }
  const id = value.toLowerCase();
  const entry = index.records.get(id);
  const vendor = index.records.get(id.slice(0, 4));
  if (entry === undefined || vendor === undefined) return { status: 'unknown' };
  if (!entry || !vendor) return { status: 'ambiguous' };
  return { status: 'matched', entry };
}

export interface UsbReference extends UsbName {
  vendor?: UsbName;
  review: boolean;
}

export interface UsbPage {
  namespace: 'USB';
  release: { version: string; project: string; source: string; credit: string; license: string; retrievedAt: string; rawSha256: string };
  coverage: Record<UsbLookup['status'], number> & { keys: number; kinds: Record<UsbName['kind'], number> };
  status: UsbLookup['status'] | 'search';
  total: number;
  offset: number;
  items: UsbReference[];
}
