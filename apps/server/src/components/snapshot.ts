import { createHash } from 'node:crypto';
import { openSync, fstatSync, closeSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import reviewed from './data/reviewed.json' with { type: 'json' };
import type { ComponentReference, ReferenceSource } from '@pc-scout/core';

export const releases = {
  techapi: {
    credit: 'Data from TechAPI', url: 'https://github.com/GetTechAPI/TechAPI',
    license: 'CC BY-SA 4.0', terms: 'https://creativecommons.org/licenses/by-sa/4.0/',
    commit: reviewed.techapi.commit, committed: reviewed.techapi.committed,
    groups: ['cpu', 'gpu', 'chipset', 'socket', 'standard', 'soc', 'laptop', 'monitor'],
  },
  techfuel: {
    credit: 'TechFuelHQ PC Builder Parts Dataset (CC BY 4.0)', url: 'https://techfuelhq.com/tools/pc-builder/',
    license: 'CC BY 4.0', terms: 'https://creativecommons.org/licenses/by/4.0/',
    commit: reviewed.techfuel.commit, committed: reviewed.techfuel.committed,
    groups: ['cpu', 'gpu', 'motherboard', 'ram', 'storage', 'psu', 'case'],
  },
};
export const sources = Object.keys(releases) as ReferenceSource[];
export const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
export function check(value: unknown, issue: string): asserts value {
  if (!value) throw new Error('Invalid component release: ' + issue);
}
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 512 &&
  !/[\x00-\x1F\x7F-\x9F\u202A-\u202E\u2066-\u2069]/u.test(v);
const slug = (v: unknown) => text(v) && /^[a-z0-9][a-z0-9-]*$/.test(v);
const date = (v: string) => /^\d{4}-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
const scalar = (v: unknown) => text(v) || Number.isFinite(v);
function citation(v: unknown) {
  if (!text(v) || !URL.canParse(v)) return false;
  const url = new URL(v);
  return url.protocol === 'https:' && !url.username && !url.password && !!url.hostname;
}

export function validate(source: ReferenceSource, rows: ComponentReference[]) {
  check(Array.isArray(rows) && rows.length && rows.length <= 50_000, 'size');
  const seen = new Set<string>();
  for (const r of rows) {
    check(Object.keys(r).every(k => ['source','group','id','name','maker','base','variant','release','citations',
      'publisherVerified','publisherCheckDate','fields'].includes(k)), 'unreviewed metadata');
    const key = r.group + '/' + r.id;
    check(r.source === source && releases[source].groups.includes(r.group) && slug(r.id) && text(r.name) &&
      (!r.base || slug(r.base)) && (r.maker == null || text(r.maker)) && !seen.has(key), 'identity ' + key);
    seen.add(key);
    check(Array.isArray(r.citations) && r.citations.length < 30 && r.citations.every(citation) &&
      (source === 'techapi' ? r.citations.length && typeof r.publisherVerified === 'boolean' && !r.publisherCheckDate :
        r.publisherVerified === undefined && !!r.publisherCheckDate && date(r.publisherCheckDate)), 'citation ' + key);
    if (r.variant !== undefined) check(r.base && r.group === 'laptop' && r.variant &&
      Object.keys(r.variant).length === 2 && ['abhinavflac/laptops-specs-dataset','Ammok/laptop_price_prediction'].includes(
        r.variant.source_dataset) && Number.isSafeInteger(r.variant.source_row), 'unreviewed variant');
    if (r.release !== undefined) check(date(r.release + ({ 4: '-01-01', 7: '-01' }[r.release.length] ?? '')), 'date');
    check(r.fields && typeof r.fields === 'object' && !Array.isArray(r.fields), 'columns');
    for (const [field, v] of Object.entries(r.fields)) {
      check(/^[a-z][a-z0-9_.]*$/.test(field) && !/(?:price|msrp|score|image|rating|url)/.test(field) &&
        (scalar(v) || typeof v === 'boolean' || (Array.isArray(v) ? v.length && v.every(scalar) :
          v && typeof v === 'object' && Object.keys(v).length && Object.entries(v).every(([k,n]) => text(k) && Number.isFinite(n)))),
      key + ' field ' + field);
    }
  }
  if (source === 'techapi') for (const { fields } of rows) {
    const sockets = fields.socket_slug ? [fields.socket_slug] : fields.sockets ?? [];
    check(Array.isArray(sockets) && sockets.every(s => seen.has('socket/' + s)), 'dangling socket');
  }
  return rows;
}

type Chunk = { sha256: string; records: number };
export function decode(bytes: Buffer, chunk: Chunk): ComponentReference[] {
  check(bytes.length <= 300_000 && digest(bytes) === chunk.sha256, 'checksum');
  const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const rows = json.trimEnd().split('\n').map(line => JSON.parse(line));
  check(Array.isArray(rows) && rows.length === chunk.records, 'chunk length');
  return rows;
}

export const bundled = fileURLToPath(new URL('./data/', import.meta.url));
function read(path: string, limit: number) {
  const fd = openSync(path, 'r');
  try {
    const info = fstatSync(fd);
    check(info.isFile() && info.size > 0 && info.size <= limit, 'file length');
    return readFileSync(fd);
  } finally { closeSync(fd); }
}

// A staged edition must satisfy the same attribution and validation as the
// serving path. The separate reviewed pin is mandatory when serving.
export function readEdition(root: string, source: ReferenceSource, pinned = true) {
  const file = (name: string) => join(root, source, name);
  const bytes = read(file('manifest.json'), 32_768);
  const data = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes));
  const { commit, committed, chunks, ...terms } = data;
  const { commit: current, committed: currentDate, ...fixed } = releases[source];
  check(JSON.stringify(terms) === JSON.stringify(fixed) && Object.keys(data).length === 8, 'license or schema');
  check(/^[a-f0-9]{40}$/.test(commit) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/.test(committed) &&
    Number.isFinite(Date.parse(committed)) && date(committed.slice(0, 10)), 'metadata');
  check(Array.isArray(chunks) && chunks.length > 0 && chunks.length <= 120, 'manifest');
  const rows = validate(source, chunks.flatMap((chunk: Chunk, i: number) => {
    check(chunk && Object.keys(chunk).length === 2 && Number.isSafeInteger(chunk.records) && chunk.records > 0 &&
      /^[0-9a-f]{64}$/.test(chunk.sha256), 'chunk');
    return decode(read(file(i + '.jsonl'), 300_000), chunk);
  }));
  const pin = { commit: String(commit), committed: String(committed), manifest: digest(bytes), records: rows.length };
  if (pinned || commit === current) check(reviewed.schema === 1 && committed === currentDate &&
    commit === current && pin.manifest === reviewed[source].manifest && rows.length === reviewed[source].records, 'reviewed pin');
  return { source, pin, rows, chunks: chunks.length };
}

export function loadReferences() {
  return sources.flatMap(source => readEdition(bundled, source).rows);
}
