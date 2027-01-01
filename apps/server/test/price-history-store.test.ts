import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { catalogFolder } from '../src/market/catalog/store.js';
import { dailyStatus } from '../src/market/daily-state.js';
import { refreshDaily } from '../src/market/daily-refresh.js';
import { downloadHistories, refreshHistories } from '../src/market/histories/refresh.js';
import { categories, digest, host, license, source } from '../src/market/histories/release.js';
import { historiesFolder, installHistories, loadHistories } from '../src/market/histories/store.js';

const now = () => Date.parse('2027-01-02T23:59:00Z');
function temporary(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'pc69-synthetic-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}

function newer() {
  return loadHistories(null).series.map(s => {
    const [, id, method, title, cents] = s.rows.at(-1)!;
    s.rows.push(['2027-01-02', id, method, title, cents + 1]);
    s.count++;
    s.through = '2027-01-02';
    s.sha256 = digest('synthetic ' + s.category);
    return s;
  });
}

test('licensed bundle independently reconciles raw records, usable dates, groups and title conflicts', () => {
  const { series, ...summary } = loadHistories(null);
  assert.deepEqual(summary, { date:'2027-01-01', observations:2005, raw:2719, groups:114, discovery:701,
    conflicts:8, missingMethod:5, duplicates:0, collected:null });
  assert.deepEqual(series.map(s => s.rows.length), [320,230,342,318,285,256,254]);
  assert.equal(series.flatMap(s => s.rows).filter(r => r[0] === summary.date).length,91);
  assert.equal(series[3]!.titles.some(t => t.includes('SNV2S/2000G')), false);
  for (const s of series) {
    assert.equal(new Set(s.rows.map(r => r[0] + '/' + r[1])).size, s.rows.length);
    assert.equal(s.rows.length + s.discovery + s.conflicts + s.missingMethod + s.duplicates, s.count);
  }
});

test('new daily series persist and reopen as a unit, interrupted writes and corrections preserve existing data', t => {
  const root = temporary(t);
  const install = (data = newer()) => installHistories(data, root, now, () => {});
  let attempt = 0;
  assert.throws(() => installHistories(newer(), root, now, () => {
    if (++attempt === 2) throw Error('lost lease');
  }), /lost lease/);
  assert.equal(loadHistories(root).observations, 2005);
  assert.equal(install().added, 7);
  assert.equal(install().added, 0);
  assert.equal(loadHistories(root, now()).observations, 2012);
  for (const edit of [
    (set: ReturnType<typeof newer>) => set[0]!.rows[0]![4]++,
    (set: ReturnType<typeof newer>) => { set[0]!.groups[set[0]!.rows[0]![1]]![0] = 'different'; },
    (set: ReturnType<typeof newer>) => { set[0]!.sha256 = digest('changed same day'); },
    (set: ReturnType<typeof newer>) => set.pop(),
    (set: ReturnType<typeof newer>) => { set[1]!.rows.shift(); set[1]!.count--; },
  ]) {
    const next = newer();
    edit(next);
    assert.throws(() => install(next));
  }
  assert.equal(loadHistories(root, now()).observations,2012);
  const file = join(historiesFolder(root),'observations.json');
  writeFileSync(file, readFileSync(file,'utf8').replace('2027-01-02','2026-12-31'));
  assert.throws(() => loadHistories(root, now()), /checksum/);
});

test('a single bounded policy read precedes every fixed licensed page and observation file', async () => {
  const responses = new Map([[host + '/robots.txt', 'User-agent: *\nAllow: /']]);
  for (const cat of categories) {
    const { page, csv, header, identifier, method } = source(cat);
    const line = header.split(',').map(key => ({
      capture_date_utc: '2027-01-01', product_id: 'test-group', title: 'Sample', price_usd:'10.00',
      seller:'Newegg listing (seller not stated)', verification_status: 'retailer_feed',
    }[key] ?? '1')).join(',');
    const file = header + '\n' + line;
    const meta = { '@type': 'Dataset', url:page, identifier, license, isAccessibleForFree:true, version:'1.0.0',
      temporalCoverage:'2027-01-01/2027-01-01', distribution:[{contentUrl:csv,encodingFormat:'text/csv'}] };
    responses.set(page,'<script type=application/ld+json>' + JSON.stringify(meta) +
      '</script><code>' + new URL(csv).pathname + '</code> (1 KB · 1 rows)</span><code class=v3-dataset-cite__sha>' +
      digest(file) + '</code><tr><th scope=row>2027-01-01</th><td>1 / 2</td><td>10</td><td><code>' + method + '1</code>');
    responses.set(csv, file);
  }
  const visits: string[] = [];
  const series = await downloadHistories(async (url, init) => {
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    visits.push(String(url));
    return new Response(responses.get(String(url)));
  }, now, new AbortController().signal, async () => {});
  assert.deepEqual(visits, [...responses.keys()]);
  assert.deepEqual(series.map(s => s.category), [...categories]);
});

test('policy refusal consumes one attempt and a rate-limit delay also blocks the other TechFuel HQ CLI', async t => {
  const root = temporary(t);
  let calls = 0;
  const request = async () => {
    calls++;
    return new Response('User-agent: *\nDisallow: /data/oled-price-observations.csv');
  };
  await assert.rejects(refreshHistories({root, now, request}), /robots/);
  assert.equal((await refreshHistories({root, now, request})).status, 'skipped');
  assert.equal(calls, 1);
  const later = () => now() + 120_000;
  const busy = async () => new Response(null, { status: 429, headers:{ 'Retry-After': '600' } });
  await assert.rejects(refreshHistories({root, now:later, request:busy}), /429/);
  const status = dailyStatus(catalogFolder(root), later(), historiesFolder(root));
  assert.equal(status.retryAfter, later() + 600_000);
  assert.equal((await refreshDaily('catalog',{root, now:later, request})).status, 'skipped');
  assert.equal(calls, 1);
});
