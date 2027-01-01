import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { bundledStorage, downloadStorage, parseStorage, sha } from '../src/market/storage/release.js';
import { installStorage, loadStorage } from '../src/market/storage/store.js';

const bundle = bundledStorage();
const testTime = Date.parse('2027-01-03T20:00:00Z');

test('1TB.us bundle accounts for every historical ask and withholds conflicts and ambiguous kit options', () => {
  const book = loadStorage(null);
  assert.deepEqual([book.rows.length, book.duplicates, book.inconsistent, book.ambiguous, book.meta.count],
    [6483, 9, 31, 20, 6543]);
  assert.equal(book.dates.length, 32);
  assert.equal(new Set(book.rows.map(r => r.seller)).size, 17);
  assert.equal(book.rows.filter(r => /NOT for NVMe/.test(r.name) && r.category === 'nvme').length, 0);
  assert.equal(book.rows.filter(r => /16GB Kit .* or 32GB/.test(r.name)).length, 0);
  assert.ok(!book.rows.some(r => /stkr8000400/i.test(r.name) && r.gb !== 8000));
  assert.equal(book.rows.find(r => r.date === '2027-01-01' && r.name.includes('KF548C38BBK2-32'))?.cents, 42999);
});

test('storage rejects bad amounts, units, future dates and gaps, even if a checksum matches', () => {
  const head = 'snapshot_date,category,name,capacity_gb,price_usd,price_per_unit_usd,unit,seller\n';
  const row = '2026-12-01,ram-ddr5,"Example, 2 x 16 GB",32,400.00,12.50,GB,Shop\n';
  const check = (line: string, through = '2026-12-01') => {
    const bytes = Buffer.from(head + line);
    return parseStorage(bytes, { through, count: 1, published: through + 'T03:00:00-08:00',
      collected: testTime, digest: sha(bytes) }, testTime);
  };
  assert.equal(check(row).rows.length, 1);
  for (const bad of ['400.001', '-40.00', '0.00']) assert.throws(() => check(row.replace('400.00', bad)));
  assert.throws(() => check(row.replace(',GB,', ',TB,')));
  assert.throws(() => check(row.replace('12.50', '12.49')));
  assert.throws(() => check(row.replace('-01,', '-02,'), '2026-12-02'));
  assert.throws(() => check(row, '2027-01-04'));
  assert.throws(() => parseStorage(bundle.bytes, { ...bundle.meta, digest: 'a'.repeat(64) }));
});

const page = 'https://1tb.us/data/';
const dataset = {
  '@type': 'Dataset', publisher: { name: '1TB.us' }, identifier: page, isAccessibleForFree: true,
  license: 'https://creativecommons.org/licenses/by/4.0/', version: '2027-01-01',
  temporalCoverage: '2026-12-01/2027-01-01', spatialCoverage: { name: 'United States' },
  dateModified: bundle.meta.published, distribution: [{ contentUrl: page + '1tb-snapshots.csv', encodingFormat: 'text/csv' }],
};
const html = '<script type="application/ld+json">' + JSON.stringify(dataset) + '</script>' +
  '<a href="/data/1tb-snapshots.csv" download>1tb-snapshots.csv</a></td><td>CSV</td><td>Archive</td><td class="num">6543</td>';
const policy = 'User-agent: *\nAllow: /';

test('only the policy, licensed dataset page and full snapshot file may be contacted', async () => {
  const calls: string[] = [];
  const fetchArchive = (robots: string, pageHtml: string) => downloadStorage(async (url, init) => {
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    calls.push(String(url));
    if (String(url).endsWith('/robots.txt')) return new Response(robots);
    if (String(url) === page) return new Response(pageHtml);
    return new Response(Buffer.from(bundle.bytes));
  });
  await assert.rejects(fetchArchive(policy + '\nDisallow: /data/', html), /policy/);
  assert.equal(calls.length, 1);
  for (const changed of [html.replace('by/4.0', 'by-nc/4.0'), html + html, html.replace('snapshots', 'prices')]) {
    await assert.rejects(fetchArchive(policy, changed), /license/);
  }
  assert.equal(calls.length, 7);
  const result = await fetchArchive(policy, html);
  assert.deepEqual(calls.slice(-3), ['https://1tb.us/robots.txt', page, page + '1tb-snapshots.csv']);
  assert.equal(result.meta.digest, bundle.meta.digest);
});

function extension(amount = '160.00', day = '2027-01-02') {
  const bytes = Buffer.concat([bundle.bytes, Buffer.from(day + ',nvme,Sample 1TB,1000,' + amount + ',' + amount + ',TB,Lab\r\n')]);
  return { bytes, meta: {
    count: 6544, through: day, published: day + 'T03:00:00-08:00', collected: testTime, digest: sha(bytes),
  } };
}

test('refresh is repeat-safe and never replaces an earlier price, including after a local read fault', t => {
  t.mock.method(Date, 'now', () => testTime);
  const folder = mkdtempSync(join(tmpdir(), 'pcs-storage-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  assert.equal(installStorage(bundle, folder), 0);
  assert.equal(installStorage(extension(), folder), 1);
  assert.equal(installStorage(extension(), folder), 0);
  const path = join(folder, 'snapshots.json');
  const saved = readFileSync(path);
  assert.throws(() => installStorage(extension('150.00'), folder), /Conflicting/);
  assert.throws(() => installStorage(bundle, folder), /obsolete/);
  assert.throws(() => installStorage(extension('150.00', '2027-01-03'), folder), /missing days/);
  assert.deepEqual(readFileSync(path), saved);
  assert.equal(loadStorage(folder).rows.length, 6484);
  writeFileSync(path, 'broken');
  assert.throws(() => installStorage(extension(), folder));
  assert.equal(readFileSync(path, 'utf8'), 'broken');
});
