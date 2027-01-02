import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readIndexedWeek } from '../src/market/weekly-index/index.mjs';
import { weekOf } from '../src/market/release.mjs';
import { sites } from '../src/market/publication.mjs';

function temp(t: { after: (fn: () => void) => void }) {
  const folder = mkdtempSync(join(tmpdir(), 'weekly-index-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

const asOf = Date.parse('2029-01-01T00:00:00Z');
function release(offset: number, generated?: string) {
  const start = Date.parse('2026-12-28') + offset * 7 * 86_400_000;
  const date = (d: number) => new Date(start + d * 86_400_000).toISOString().slice(0,10);
  const week = weekOf(start);
  const documents = sites(week).map((name: string, i: number) => ({
    week, site: name + '.live', from: date(0), to: date(6), generated: generated ?? date(7) + 'T12:00:00Z',
    dataset: 'Pricify weekly PC hardware prices', attribution: 'Pricify (pricify.ai)', license: 'CC BY 4.0',
    currency: 'USD', timezone: 'America/New_York',
    products: [{ product_id: 1+i, category: ['cpu','hdd','psu','ram','gpu','ssd','gpu','ram','mobo','case'][i],
      maker: 'Lab', name: 'Generated', part_number: null, upc: null, url: 'https://' + name + '.live/lab',
      typical_price_end: null, prev_week_close: null, week_close: 5,
      daily: Array.from({length:7}, (_, d) => ({date:date(d), low:d ? 5 : null,
        low_store:d ? 'Test' : null, retailers_in_stock: d ? 1 : 0})) }],
  }));
  return { name: week + '.json', bytes: JSON.stringify({revision:'c'.repeat(40), documents}) };
}

test('explicit local reads validate releases, filenames and digests without side effects', t => {
  const folder = temp(t);
  const opts = { folder, asOf };
  const first = release(0);
  writeFileSync(join(folder, first.name), first.bytes);
  writeFileSync(join(folder,'2027-W01.json'), first.bytes);
  writeFileSync(join(folder,'2027-W02.json'), Buffer.alloc(5_000_001));
  mkdirSync(join(folder,'2027-W03.json'));
  const before = readdirSync(folder);
  assert.equal(readIndexedWeek('2026-W53', opts).rows.length, 10);
  assert.throws(() => readIndexedWeek('2026-W53', {...opts, digest:'stale'}), /changed/);
  for (const week of ['2027-W01','2027-W02','2027-W03','2027-W04']) assert.equal(readIndexedWeek(week, opts), null);
  assert.throws(() => readIndexedWeek('../no', opts), /Invalid/);
  assert.deepEqual(readdirSync(folder), before);
});
