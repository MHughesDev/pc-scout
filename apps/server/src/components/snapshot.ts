import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ComponentReference, ReferenceSource } from '@pc-scout/core';

export const releases = {
  techapi: {
    credit: 'Data from TechAPI', url: 'https://github.com/GetTechAPI/TechAPI',
    license: 'CC BY-SA 4.0', terms: 'https://creativecommons.org/licenses/by-sa/4.0/',
    commit: 'f0e2f7b929b072947b2dbc60798a2178ab6bba63', committed: '2026-12-21T06:56:02+09:00',
    groups: ['cpu', 'gpu', 'chipset', 'socket', 'standard', 'soc', 'laptop', 'monitor'],
  },
  techfuel: {
    credit: 'TechFuelHQ PC Builder Parts Dataset (CC BY 4.0)', url: 'https://techfuelhq.com/tools/pc-builder/',
    license: 'CC BY 4.0', terms: 'https://creativecommons.org/licenses/by/4.0/',
    commit: 'bf3a2c62b9fd1354c6e4425d35ad0d327d9f6304', committed: '2026-09-30T20:19:45-05:00',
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
    const key = r.group + '/' + r.id;
    check(r.source === source && releases[source].groups.includes(r.group) && slug(r.id) && text(r.name) &&
      (!r.base || slug(r.base)) && (r.maker == null || text(r.maker)) && !seen.has(key), 'identity ' + key);
    seen.add(key);
    check(Array.isArray(r.citations) && r.citations.length < 30 && r.citations.every(citation) &&
      (source === 'techapi' ? r.citations.length && typeof r.publisherVerified === 'boolean' && !r.publisherCheckDate :
        r.publisherVerified === undefined && !!r.publisherCheckDate && date(r.publisherCheckDate)), 'citation ' + key);
    if (r.variant) check(r.base && text(r.variant.source_dataset) && Number.isSafeInteger(r.variant.source_row), 'variant');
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

export function loadReferences() {
  return sources.flatMap(source => {
    const file = (name: string) => readFileSync(new URL('./data/' + source + '/' + name, import.meta.url));
    const manifest: { commit: string; terms: string; chunks: Chunk[] } = JSON.parse(file('manifest.json').toString());
    check(manifest.commit === releases[source].commit && manifest.terms === releases[source].terms &&
      manifest.chunks.length <= 120, 'manifest');
    const rows = validate(source, manifest.chunks.flatMap((chunk, i) => decode(file(i + '.jsonl'), chunk)));
    check(rows.length === (source === 'techapi' ? 18426 : 126), 'incomplete publication');
    return rows;
  });
}
