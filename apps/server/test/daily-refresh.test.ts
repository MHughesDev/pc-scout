import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { publicationPeer, refreshDaily, runDaily } from '../src/market/daily-refresh.js';
import { dailyStatus, dayMs } from '../src/market/daily-state.js';
import { catalogFolder, loadCatalog, reserveDownload } from '../src/market/catalog/store.js';
import { bundledStorage } from '../src/market/storage/release.js';
import { storageFolder } from '../src/market/storage/store.js';

const start = Date.parse('2027-01-05T14:00:00Z');
const policy = 'User-agent: *\nAllow: /';
const sample = readFileSync(new URL('../src/market/catalog/2027-01-01.csv', import.meta.url), 'utf8');

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'pc-scout-daily-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const time = { at: start };
  const now = () => time.at;
  const folder = catalogFolder(root);
  return { root, now, time, folder, status: () => dailyStatus(folder, now()) };
}

function release(day: string, cached = false) {
  const bytes = sample.replaceAll('2027-01-01', day);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const file = '/data/live-1p-pc-parts-deals-2026.csv';
  const doc = {
    '@type': 'Dataset', identifier: 'techfuelhq-live-1p-pc-parts-deals',
    url: 'https://techfuelhq.com/data/pc-parts-deal-finder/', isAccessibleForFree: true,
    license: 'https://creativecommons.org/licenses/by/4.0/',
    distribution: [{ contentUrl: 'https://techfuelhq.com' + file, encodingFormat: 'text/csv' }],
  };
  const html = '<script type=application/ld+json>' + JSON.stringify(doc) + '</script>' +
    '<span><code>' + file + '</code> (54 KB · 210 rows)</span><code class=v3-dataset-cite__sha>' + sha + '</code>';
  return async (url: string | URL | Request) => {
    if (String(url).endsWith('/robots.txt')) return new Response(policy);
    if (String(url) === doc.url) return new Response(html);
    return new Response(bytes, { headers: cached ? { Age: '0' } : {} });
  };
}

test('CLI and worker share a durable reservation, cached replays cannot renew verification or addition', async t => {
  const f = fixture(t);
  const day = '2027-01-03';
  const check = () => refreshDaily('catalog', { ...f, request: release(day) });
  const [one, two] = await Promise.all([check(), check()]);
  assert.equal(one.status, 'checked');
  assert.equal(one.added, 209);
  assert.equal(two.status, 'skipped');
  assert.equal(f.status().lastVerified, start);
  assert.equal(f.status().verifiedDay, day);
  assert.equal(f.status().lastAddition, start);
  assert.equal(reserveDownload(f.folder, start), false);
  f.time.at += dayMs;
  const cached = await refreshDaily('catalog', { ...f, request: release(day, true) });
  assert.equal(cached.status, 'cached');
  assert.equal(cached.added, 0);
  assert.equal(f.status().lastVerified, start);
  assert.equal(f.status().lastAddition, start);
  f.time.at += dayMs;
  assert.equal((await check()).added, 0);
  assert.equal(f.status().lastVerified, f.now());
  assert.equal(f.status().lastAddition, start);
  assert.equal(loadCatalog(f.folder, f.now()).days.length, 2);
});

test('Retry-After across midnight survives new readers, CLI reservations and transport failures', async t => {
  const f = fixture(t);
  f.time.at = Date.parse('2027-01-05T23:59:59Z');
  const until = f.now() + 20 * 3600_000;
  const denied = async () => new Response(null, { status: 429, headers: { 'retry-after': new Date(until).toUTCString() } });
  await assert.rejects(refreshDaily('catalog', { ...f, request: denied }), /429/);
  assert.equal(f.status().state, 'failed');
  f.time.at += 1500;
  assert.equal(f.status().retryAfter, until);
  assert.equal(f.status().next, until);
  assert.equal((await refreshDaily('catalog', { ...f, request: denied })).status, 'skipped');
  assert.equal(reserveDownload(f.folder, f.now()), false);
  f.time.at = until;
  assert.equal((await refreshDaily('catalog', { ...f, request: release('2027-01-01') })).status, 'checked');
});

test('a midnight race cannot publish the stale owner’s file or overwrite the replacement result', async t => {
  const f = fixture(t);
  f.time.at = Date.parse('2027-01-05T23:59:59Z');
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  const slow = refreshDaily('catalog', { ...f, request: async url => {
    if (String(url).endsWith('.csv')) { entered.resolve(); await resume.promise; }
    return release('2027-01-04')(url);
  } });
  await entered.promise;
  f.time.at += 2000;
  const replace = () => refreshDaily('catalog', { ...f, request: release('2027-01-05') });
  assert.equal((await replace()).status, 'skipped');
  f.time.at += 301000;
  assert.equal(f.status().state, 'interrupted');
  assert.equal((await replace()).status, 'checked');
  resume.resolve();
  await assert.rejects(slow, /lease expired/);
  assert.equal(f.status().verifiedDay, '2027-01-05');
  assert.deepEqual(loadCatalog(f.folder, f.now()).days.map(day => day.date), ['2027-01-05', '2027-01-01']);
});

test('independent storage checks retain the publisher date separately and reject malformed updates', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const f = fixture(t);
  const bundle = bundledStorage();
  const page = 'https://1tb.us/data/';
  const doc = {
    '@type': 'Dataset', publisher: { name: '1TB.us' }, identifier: page, isAccessibleForFree: true,
    license: 'https://creativecommons.org/licenses/by/4.0/', version: '2027-01-01',
    temporalCoverage: '2026-12-01/2027-01-01', spatialCoverage: { name: 'United States' },
    dateModified: bundle.meta.published, distribution: [{ contentUrl: page + '1tb-snapshots.csv', encodingFormat: 'text/csv' }],
  };
  const html = '<script type="application/ld+json">' + JSON.stringify(doc) + '</script>' +
    '<a href="/data/1tb-snapshots.csv" download>CSV</a></td><td>CSV</td><td>File</td><td class="num">6543</td>';
  assert.equal(reserveDownload(f.folder, f.now()), true);
  const result = await refreshDaily('storage', { ...f, request: async url => new Response(
    String(url).endsWith('/robots.txt') ? policy : String(url) === page ? html : Buffer.from(bundle.bytes)) });
  assert.equal(result.status, 'checked');
  assert.equal(result.added, 0);
  assert.equal(result.published, bundle.meta.published);
  const dir = storageFolder(f.root);
  f.time.at += dayMs;
  await assert.rejects(refreshDaily('storage', { ...f, request: async () => new Response('<html>challenge</html>') }));
  assert.equal(dailyStatus(dir, f.now()).state, 'failed');
  assert.equal(dailyStatus(dir, f.now()).lastVerified, start);
  assert.equal(dailyStatus(dir, f.now()).lastAddition, null);
});

test('different publications on one host serialize runs and honor each other’s Retry-After', async t => {
  for (const first of ['catalog', 'histories']) {
    const f = fixture(t);
    const sub = publicationPeer('catalog', f.folder)!;
    const started = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
    let calls = 0;
    const request = async () => {
      calls++;
      started.resolve();
      await resume.promise;
      return new Response(null, { status: 429, headers: { 'Retry-After': '172800' } });
    };
    const parent = () => refreshDaily('catalog', { ...f, request });
    const child = () => runDaily(sub, { ...f, request }, async read => {
      if (!(await read('https://publisher.invalid/test')).ok) throw new Error('429');
      return { date: '2027-01-05', added: 0 };
    }, f.folder);
    const [one, other] = first === 'catalog' ? [parent, child] as const : [child, parent] as const;
    const inFlight = one();
    await started.promise;
    assert.equal((await other()).status, 'skipped');
    resume.resolve();
    await assert.rejects(inFlight, /429/);
    f.time.at += dayMs;
    assert.equal((await other()).status, 'skipped');
    assert.equal(dailyStatus(f.folder, f.now(), sub).retryAfter, start + dayMs * 2);
    assert.equal(dailyStatus(sub, f.now(), f.folder).retryAfter, start + dayMs * 2);
    assert.equal(calls, 1);
    f.time.at += dayMs;
    await assert.rejects(other(), /429/);
    assert.equal(calls, 2);
  }
});
