import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';

export const license = 'https://edg.epa.gov/EPA_Data_License.html';
export const publisher = 'U.S. Environmental Protection Agency';
export const datasets = {
  'rxdj-2c88': 'Computers V9.0', 'qbg3-d468': 'Displays', 'ifxy-2uty': 'Uninterruptible Power Supplies',
  'qifb-fcj2': 'Enterprise Servers', 'n8cx-m62r': 'Large Network Equipment',
  '3uec-2gqf': 'Data Center Storage - Block I/O', 't2v6-g4nf': 'Imaging Equipment',
};
export type Dataset = keyof typeof datasets;
export const ids = Object.keys(datasets) as Dataset[];
export const endpoint = (id: Dataset) => 'https://data.energystar.gov/resource/' + id + '.json?$limit=10000';
export const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
export function check(value: unknown, problem: string): asserts value {
  if (!value) throw new Error('Invalid ENERGY STAR ' + problem);
}

type Field = { key: string; label: string; type: 'number' | 'text' | 'calendar_date' };
export type RecordRow = Record<string, string> & { pd_id: string; brand_name: string; model_number: string; markets: string };
export type Source = {
  id: Dataset; name: string; source: string; license: string; publisher: string;
  updated: string; responseDate: string; collected: string; dataSha256: string; metadataSha256: string;
};

const date = (s: string) => Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
const safe = (s: unknown, limit: number): s is string => typeof s === 'string' &&
  s.length <= limit && !!s.trim() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(s);

// SODA serializes numbers as strings. Retain original precision, units and
// configuration qualifiers. In particular, do not reduce ranges to scalars.
export function validate(id: Dataset, snapshot: { source: Source; fields: Field[]; rows: RecordRow[] }) {
  const { source, fields, rows } = snapshot;
  check(source.id === id && source.source === endpoint(id) && source.name === datasets[id] &&
    source.license === license && source.publisher === publisher &&
    [source.dataSha256, source.metadataSha256].every(v => /^[a-f0-9]{64}$/.test(v)), 'provenance');
  check([source.updated, source.responseDate, source.collected].every(date) &&
    source.updated <= source.responseDate && Date.parse(source.responseDate) <= Date.parse(source.collected) + 60_000,
  'source dates');
  check(Array.isArray(fields) && fields.length > 0 && fields.length <= 256, 'field count');
  const schema = new Map<string, string>();
  for (const { key, label, type } of fields) {
    check(/^[a-z_][a-z0-9_]{0,159}$/.test(key) && !Object.hasOwn(Object.prototype, key) &&
      !schema.has(key) && safe(label, 256) && ['text', 'number', 'calendar_date'].includes(type), 'field');
    schema.set(key, type);
  }
  check(Array.isArray(rows) && rows.length > 0 && rows.length < 10_000, 'empty or potentially truncated publication');
  const seen = new Set<string>();
  for (const row of rows) {
    check(row && typeof row.pd_id === 'string' && /^\d{7}$/.test(row.pd_id) && !seen.has(row.pd_id) &&
      safe(row.brand_name, 256) && safe(row.model_number, 512) && safe(row.markets, 256), 'identity');
    seen.add(row.pd_id);
    for (const [key, val] of Object.entries(row)) {
      const type = schema.get(key);
      check(type && safe(val, 4096), 'cell');
      if (type === 'number') check(/^-?\d+(?:\.\d+)?$/.test(val) && Number.isFinite(Number(val)), 'number');
      if (type === 'calendar_date') check(date(val + 'Z'), 'date');
    }
  }
  return snapshot;
}

type Manifest = Record<Dataset, { records: number; sha256: string }>;
export function decode(id: Dataset, bytes: Buffer, entry: Manifest[Dataset]) {
  check(bytes.length <= 1_000_000 && digest(bytes) === entry.sha256, 'bundle checksum');
  const data = brotliDecompressSync(bytes, { maxOutputLength: 8_000_000 });
  const result = validate(id, JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)));
  check(result.rows.length === entry.records, 'row count');
  return result;
}

export function loadSnapshots() {
  const manifest: Manifest = JSON.parse(readFileSync(new URL('./data/manifest.json', import.meta.url), 'utf8'));
  return ids.map(id => decode(id, readFileSync(new URL('./data/' + id + '.br', import.meta.url)), manifest[id]));
}
