import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { retailAllowed } from '@pc-scout/providers';
import { fields, cents } from '../catalog/parse.js';
import { read } from '../catalog/download.js';

const host = 'https://1tb.us';
export const page = host + '/data/';
const csv = page + '1tb-snapshots.csv';
const header = 'snapshot_date,category,name,capacity_gb,price_usd,price_per_unit_usd,unit,seller';
export const categories = ['nvme', 'sata-ssd', 'ext-ssd', 'hdd', 'ext-hdd', 'microsd', 'ram-ddr4', 'ram-ddr5'];
export const limit = 8 * 1024 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true });
export type Snapshot = { through: string; published: string; count: number; digest: string; collected: number };
export type Evidence = {
  date: string; category: string; name: string; gb: number; cents: number; unitCents: number; unit: string; seller: string;
};

function requireValid(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error('Storage archive ' + reason);
}
function date(s: string) {
  return /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
}

// Never resolve an option selector to just one capacity. Check kit totals before
// comparing any freestanding amounts. A reported module size is not the kit size.
function conflicts({ name, category, gb }: Evidence) {
  if (category === 'nvme' && /\bSATA\b/i.test(name)) return true;
  if (/\bSTKR8000400\b/i.test(name) && gb !== 8000) return true;
  let text = name;
  if (category.startsWith('ram-')) {
    if (new RegExp(category === 'ram-ddr4' ? 'DDR5' : 'DDR4', 'i').test(name)) return true;
    let mismatch = false;
    text = name.replace(/\b(\d+)\s*[x×]\s*(\d+)\s*GB\b|\b(\d+)\s*GB\s*[x×]\s*(\d+)\b/gi,
      (_, n, size, reverse, count) => {
        if (Number(n ?? count) * Number(size ?? reverse) !== gb) mismatch = true;
        return ' ';
      });
    if (mismatch) return true;
  }
  for (const match of text.matchAll(/\b(\d+(?:\.\d+)?)\s*(GB|TB)\b(?!\s*\/s)/gi)) {
    if (Number(match[1]) * (match[2]!.toUpperCase() === 'TB' ? 1000 : 1) !== gb) return true;
  }
  return false;
}

export const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export function parseStorage(bytes: Uint8Array, meta: Snapshot, now = Date.now()) {
  requireValid(bytes.length <= limit && sha(bytes) === meta.digest, 'checksum or size');
  requireValid(date(meta.through) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d-0[78]:00$/.test(meta.published)
    && meta.published.slice(0, 10) === meta.through && Date.parse(meta.published) <= meta.collected
    && Number.isSafeInteger(meta.collected) && meta.collected <= now, 'dates');
  const lines = decoder.decode(bytes).split(/\r?\n/, 100003);
  if (lines.at(-1) === '') lines.pop();
  requireValid(lines.shift() === header && lines.length > 0 && lines.length <= 100000 &&
    meta.count === lines.length, 'incomplete CSV');
  const dates = new Set<string>();
  const accepted = new Map<string, Evidence | null>();
  const seen = new Set<string>();
  let duplicates = 0, inconsistent = 0, ambiguous = 0, latestCount = 0;
  for (const line of lines) {
    const [day, category, name, capacity, price, rate, unit, seller] = fields(line, 8) as string[] &
      [string, string, string, string, string, string, string, string];
    requireValid(date(day) && day >= '2026-12-01' && day <= meta.through, 'observation day');
    requireValid(categories.includes(category) && unit === (category.startsWith('ram-') ? 'GB' : 'TB') &&
      /^[1-9]\d{0,5}$/.test(capacity) && seller.length <= 80 && !/https?:\/\/|www\.|@/i.test(name + seller), 'identity');
    const gb = Number(capacity);
    const row = { date: day, category, name, gb, cents: cents(price), unitCents: cents(rate), unit, seller };
    // Rounding ties in the publisher file occur in both directions.
    requireValid(2 * Math.abs(row.cents * (unit === 'TB' ? 1000 : 1) - row.unitCents * gb) <= gb, 'unit rate');
    dates.add(day);
    if (day === meta.through) latestCount++;
    const key = JSON.stringify([day, category, name, gb, seller]);
    const exact = key + '/' + row.cents + '/' + row.unitCents;
    if (seen.has(exact)) { duplicates++; continue; }
    seen.add(exact);
    if (conflicts(row)) { inconsistent++; continue; }
    if (accepted.has(key)) {
      ambiguous += accepted.get(key) ? 2 : 1;
      accepted.set(key, null);
    } else accepted.set(key, row);
  }
  const rows = [...accepted.values()].filter((r): r is Evidence => r !== null);
  requireValid(rows.length && dates.has(meta.through) && dates.size ===
    1 + (Date.parse(meta.through) - Date.parse('2026-12-01')) / 86400000, 'missing days');
  return { meta, rows, latestCount, dates: [...dates].sort().reverse(), duplicates, inconsistent, ambiguous };
}

export function bundledStorage() {
  const bytes = gunzipSync(Buffer.from(readFileSync(new URL('./2027-01-01.gz.b64', import.meta.url), 'ascii'),
    'base64'), { maxOutputLength: limit });
  const meta = {
    through: '2027-01-01', published: '2027-01-01T03:23:15-08:00', count: 6543,
    digest: '3efdb538fc791eb17c63bbf8ed2188e95d4de14799333ff770ae035b8c2f30e4',
    collected: Date.parse('2027-01-01T18:49:56.502Z'),
  };
  requireValid(sha(bytes) === meta.digest, 'bundle mismatch');
  return { bytes, meta };
}

// All links are fixed. Do not fetch current listings, affiliate links or third-party indices.
export async function downloadStorage(request = fetch) {
  const signal = AbortSignal.timeout(45000);
  const policy = decoder.decode(await read(request, signal, host + '/robots.txt', 'Robots', 'text/plain', 512 * 1024));
  requireValid([page, csv].every(url => retailAllowed(policy, new URL(url))), 'policy refused');
  const html = decoder.decode(await read(request, signal, page, 'Publisher', 'text/html', 512 * 1024));
  const docs = [...html.matchAll(/<script type="application\/ld\+json">([^<]{1,32768})<\/script>/g)]
    .map(m => JSON.parse(m[1]!)).filter(d => d?.['@type'] === 'Dataset');
  const doc = docs[0];
  const counts = [...html.matchAll(/<a href="\/data\/1tb-snapshots\.csv" download>[^<]+<\/a><\/td><td>CSV<\/td><td>[^<]+<\/td><td class="num">([1-9]\d{0,5})<\/td>/g)];
  requireValid(docs.length === 1 && doc.identifier === page && doc.publisher?.name === '1TB.us' &&
    doc.isAccessibleForFree === true && doc.license === 'https://creativecommons.org/licenses/by/4.0/' &&
    doc.temporalCoverage === '2026-12-01/' + doc.version && doc.spatialCoverage?.name === 'United States' &&
    doc.distribution?.filter((f: Record<string, string>) => f.contentUrl === csv && f.encodingFormat === 'text/csv').length === 1 &&
    counts.length === 1 && date(doc.version) && Date.parse(doc.dateModified) <= Date.now(), 'publication or license changed');
  const bytes = await read(request, signal, csv, 'Storage CSV', 'text/csv', limit);
  const meta: Snapshot = {
    through: doc.version, published: doc.dateModified, count: Number(counts[0]![1]),
    digest: sha(bytes), collected: Date.now(),
  };
  return { bytes, meta };
}
