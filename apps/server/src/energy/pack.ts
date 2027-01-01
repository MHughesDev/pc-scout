// Offline, maintainer-only release builder. Read specifically staged SODA
// files, never credentials. Only publish a new directory after validation.
import { readFileSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { datasets, ids, check, digest, endpoint, license, publisher, validate, decode } from './snapshot.js';

const [, , input, output] = process.argv;
check(input && output && process.argv.length === 4, 'usage: pack.ts STAGING NEW_DIRECTORY');
const decoder = new TextDecoder('utf-8', { fatal: true });
function file(name: string, limit: number) {
  const path = join(input!, name);
  const stat = statSync(path);
  check(stat.isFile() && stat.size > 0 && stat.size <= limit, 'file size');
  const bytes = readFileSync(path);
  return { text: decoder.decode(bytes), sha: digest(bytes), time: stat.mtime };
}

const blobs = ids.map(id => {
  const meta = file(id + '.data', 1_000_000);
  const view = JSON.parse(meta.text);
  const terms = view.metadata?.custom_fields?.['Common Core'];
  check(view.id === id && view.name === 'ENERGY STAR Certified ' + datasets[id] &&
    view.provenance === 'official' && view.category === 'Active Specifications' &&
    view.publicationStage === 'published' && terms?.License === license && terms.Publisher === publisher, 'metadata');
  const fields = view.columns.map((c: Record<string, string>) => ({ key: c.fieldName, label: c.name, type: c.dataTypeName }));
  const headers = file(id + '.json.head', 64_000).text.trim().split(/\r?\n\r?\n/).at(-1)!;
  const header = (key: string) => headers.split(/\r?\n/).find(line => line.toLowerCase().startsWith(key + ':'))
    ?.slice(key.length + 1).trim() ?? '';
  check(/^HTTP\/\d(?:\.\d)? 200\b/.test(headers) && header('x-soda2-data-out-of-date') === 'false', 'response');
  const data = file(id + '.json', 7_500_000);
  const source = { id, name: datasets[id], source: endpoint(id), license, publisher,
    updated: new Date(header('last-modified')).toISOString(), responseDate: new Date(header('date')).toISOString(),
    collected: data.time.toISOString(), dataSha256: data.sha, metadataSha256: meta.sha };
  check(data.time.getTime() <= Date.now(), 'collection time');
  const snapshot = validate(id, { source, fields, rows: JSON.parse(data.text) });
  const bytes = brotliCompressSync(JSON.stringify(snapshot), { params: { [constants.BROTLI_PARAM_QUALITY]: 8 } });
  const entry = { records: snapshot.rows.length, sha256: digest(bytes) };
  decode(id, bytes, entry);
  return { id, bytes, entry };
});
mkdirSync(output);
for (const { id, bytes } of blobs) writeFileSync(join(output, id + '.br'), bytes, { flag: 'wx' });
const manifest = Object.fromEntries(blobs.map(({ id, entry }) => [id, entry]));
writeFileSync(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
console.log(manifest);
