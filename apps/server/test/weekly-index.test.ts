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

import { weeklyPage, weeklyPages } from '../src/market/weekly-index/index.mjs';

test('the full bundle reconciles at the release pins without synthesizing gaps', () => {
  const result = weeklyPage({ folder:null });
  assert.equal(result.next, null);
  assert.deepEqual(result.backfill, []);
  assert.deepEqual([result.counts.loaded, result.counts.observations, result.counts.missingDays], [12, 68376, 1813]);
  assert.equal(result.rows.reduce((sum, r) => sum + r.products, 0), 10027);
  for (const row of result.rows) {
    assert.equal(row.selected, 'bundle');
    assert.match(row.digest, /^[a-f0-9]{64}$/);
    assert.match(row.revision, /^[a-f0-9]{40}$/);
  }
});

test('same-time conflicts and older releases keep bundle evidence, later corrections replace it once', t => {
  const folder = temp(t);
  const fromBundle = readIndexedWeek('2026-W52', { folder:null });
  const generated = fromBundle.feeds[0].generated;
  const name = join(folder, '2026-W52.json');
  for (const [date, status] of [[generated,'conflict'], ['2026-12-28T05:59:59Z','older'],
    ['2026-12-29T00:00:00Z','revised']] as const) {
    writeFileSync(name, release(-1, date).bytes);
    const result = weeklyPage({ folder });
    assert.equal(result.counts[status], 1);
    assert.equal(result.rows[0].selected, status === 'revised' ? 'download' : 'bundle');
    assert.equal(result.rows[0].downloadedRevision, 'c'.repeat(40));
    assert.equal(result.rows[0].bundledRevision, fromBundle.revision);
    assert.equal(result.counts.observations, status === 'revised' ? 68376 - 6839 + 60 : 68376);
    assert.equal(result.counts.loaded, 12);
  }
});

test('deep inventory crosses ISO years and a missing boundary, without losing older files', t => {
  t.mock.method(Date, 'now', () => asOf);
  const folder = temp(t);
  for (let offset = 0; offset < 60; offset++) {
    if (offset === 52) continue;
    const file = release(offset);
    writeFileSync(join(folder, file.name), offset === 0 ? '{' : file.bytes);
  }
  const pages = [...weeklyPages({folder,limit:7})];
  const rows = pages.flatMap(p => p.rows);
  assert.equal(rows.length, 71);
  assert.equal(new Set(rows.map(r => r.week)).size, rows.length);
  assert.equal(rows.filter(r => r.outsideView).length, 32);
  assert.equal(pages.reduce((n,p) => n+p.counts.omitted,0),33);
  assert.deepEqual(pages.flatMap(p => p.backfill), ['2027-W52','2026-W53']);
  assert.equal(pages.reduce((n,p) => n+p.counts.observations,0),68376 + 58*60);
  assert.equal(pages.reduce((n,p) => n+p.counts.invalid,0),1);
  assert.deepEqual([...weeklyPages({folder,limit:7,cursor:pages[0].next})], pages.slice(1));
  assert.deepEqual(weeklyPage({folder,limit:2,cursor:pages[0].next}).rows, rows.slice(7,9));
  const older = rows.find(r => r.week === '2027-W01');
  assert.equal(readIndexedWeek(older.week, {folder,digest:older.digest}).rows.length, 10);
  assert.throws(() => weeklyPage({folder,limit:53}), /page size/);
  assert.throws(() => weeklyPage({folder,cursor:pages[0].next+'x'}), /cursor/);
  writeFileSync(join(folder, '2027-W52.json'), release(52).bytes);
  assert.throws(() => weeklyPage({folder,cursor:pages[0].next}), /archive changed/);
});

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('a new CLI process resumes the next page and never creates a missing archive', t => {
  const root = temp(t);
  const cli = fileURLToPath(new URL('../src/market/weekly-index/cli.mjs', import.meta.url));
  const run = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [cli, ...args], {
    env: {...process.env, PC_SCOUT_MARKET_DIR:join(root,'absent')}, encoding:'utf8',
  }));
  const page = run('6');
  const resumed = run('6',page.next);
  assert.equal(page.rows[5].week,'2026-W47');
  assert.equal(resumed.rows[0].week,'2026-W46');
  assert.equal(resumed.next,null);
  assert.equal(page.counts.observations + resumed.counts.observations,68376);
  assert.deepEqual(readdirSync(root),[]);
});
