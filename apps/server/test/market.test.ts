import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { createMarket, registerMarket } from '../src/market/index.js';
import { catchUp, refreshWeek, loadWeeks, deepCatchUp } from '../src/market/refresh.mjs';

test('all packaged weeks reconcile repeated products, missing prices and real retailer lows', () => {
  const { weeks } = loadWeeks(null);
  assert.equal(weeks.length, 12);
  const ids = new Set<number>();
  let gaps = 0, priced = 0, duplicateWeeks = 0;
  for (const release of weeks) {
    const byWeek = new Set<number>();
    duplicateWeeks += release.feeds.reduce((n, f) => n + f.count, 0) - release.rows.length;
    for (const [id, , , , , , feed, url, , days] of release.rows) {
      assert.ok(!byWeek.has(id));
      byWeek.add(id);
      ids.add(id);
      assert.equal(new URL(url).origin, 'https://' + release.feeds[feed]!.site);
      assert.equal(days.length, 7);
      for (const [amount, store, count] of days) {
        if (amount === null) {
          assert.equal(store, null);
          gaps++;
        } else {
          assert.ok(Number.isSafeInteger(amount) && amount > 0 && count > 0);
          assert.ok(release.stores[store!]);
          priced++;
        }
      }
    }
  }
  assert.deepEqual([ids.size, duplicateWeeks, gaps, priced], [2278, 323, 1813, 68376]);
});

test('query a real kit by MPN, inspect dates, exclude unknown closings and sort comparable drops', async t => {
  const app = Fastify();
  t.after(() => app.close());
  registerMarket(app, null);
  const kit = await app.inject('/api/market?q=CP2K16G60C36U5W&category=ram&maxCents=44000');
  assert.equal(kit.statusCode, 200);
  const page = kit.json();
  assert.equal(page.total, 1);
  assert.equal(page.items[0].cents, 43999);
  assert.equal(page.items[0].end, '2026-12-27');
  const series = (await app.inject('/api/market/2721?week=2026-W52')).json();
  assert.equal(series.weeks[0].days[6].cents, 43999);
  assert.match(series.weeks[0].source, /2026\/W52\/json\/rams\.live\.json$/);
  assert.equal((await app.inject('/api/market?week=2026-W52&maxCents=30000&q=CP2K16G60C36U5W')).json().total, 0);
  assert.equal((await app.inject('/api/market?maxCents=-1')).statusCode, 400);
  assert.equal((await app.inject('/api/market/99999999')).statusCode, 404);
  const book = createMarket(null);
  assert.equal(book.list({ week: 'all' }).total, 2278);
  assert.equal(book.list().total, 1000);
  assert.equal(book.list({ maxCents: 1_000_000_000 }).total, 972);
  const corrected = book.list({ week: '2026-W49', q: 'TX400-GF' }).items.find(r => r.id === 36578);
  assert.equal(corrected?.previousCents, 9999);
  assert.equal(corrected?.delta, 0);
  assert.equal(book.history(36578, '2026-W48')?.weeks[0]?.days[6]?.cents, 11355);
  assert.equal(book.list({ week: '2026-W49', order: 'drop', q: 'TX400-GF' }).total, 0);
  const drops = book.list({ order: 'drop' }).items;
  assert.ok(drops.length > 5 && drops.every((item, i) => item.delta! < 0 && (!i || drops[i-1]!.delta! <= item.delta!)));
  assert.equal(book.list({ week: '2026-W41', order: 'drop' }).total, 0);
});

const revision = 'a'.repeat(40);
function mockRequest(issue = '', release = '2026-W52', first = '2026-12-21'): typeof fetch {
  const date = (n: number) => new Date(Date.parse(first) + n * 86_400_000).toISOString().slice(0, 10);
  const dates = Array.from({ length: 7 }, (_, i) => date(i));
  const publication = date(7) + (issue === 'early' ? 'T04:59:59Z' : issue === 'stale' ? 'T05:00:00Z' :
    issue === 'newer' ? 'T09:00:00Z' : 'T07:00:00Z');
  const documents = ['cpu', 'hdd', 'psu', 'rams', 'rtx', 'ssd', 'vga', 'ecc', 'motherboards', 'pccase'].map((name, index) => {
    const site = name + '.live';
    const bad = index === 9;
    return {
      dataset: 'Pricify weekly PC hardware prices', license: bad && issue === 'license' ? 'unspecified' : 'CC BY 4.0',
      attribution: 'Pricify (pricify.ai)', currency: 'USD', timezone: 'America/New_York',
      site, week: release, generated: publication, from: dates[0], to: dates[6],
      products: [{
        product_id: 900000 + index, name: issue === 'conflict' ? 'Different item' : 'Test item', maker: 'Lab', part_number: 'ABC', upc: null,
        category: ['cpu','hdd','psu','ram','gpu','ssd','gpu','ram','mobo','case'][index],
        url: bad && issue === 'url' ? 'https://store.example.com/1' : 'https://' + site + '/abc',
        typical_price_end: 22.055, week_close: 20, prev_week_close: bad && issue === 'baseline' ? -1 : null,
        daily: dates.map(date => ({ date, low: bad && issue === 'amount' ? 0 : 20, low_store: 'Test', retailers_in_stock: 1 })),
      }],
    };
  });
  const { dataset, from, to, generated, week, license, attribution } = documents[0]!;
  const manifest = {
    dataset, from, to, generated, week, license, attribution,
    files: { json: Object.fromEntries(documents.map(d => [d.site, 'json/' + d.site + '.json'])) },
    sites: Object.fromEntries(documents.map(d => [d.site, { products: d.products.length }])),
    sha256: Object.fromEntries(documents.map(d => ['json/' + d.site + '.json',
      createHash('sha256').update(JSON.stringify(d)).digest('hex')])),
  };
  return async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, 'https://raw.githubusercontent.com');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    const root = '/pricify-ai/pc-hardware-prices/' + revision + '/';
    const dated = root + 'data/' + release.replace('-', '/') + '/';
    if ([root + 'latest/manifest.json', dated + 'manifest.json'].includes(url.pathname)) return Response.json(manifest);
    assert.ok(url.pathname.startsWith(dated + 'json/'));
    const site = url.pathname.split('/').at(-1)!.slice(0, -5);
    if (site === 'pccase.live' && issue === 'down') return new Response(null, { status: 503 });
    if (site === 'pccase.live' && issue === 'corrupt') return Response.json({ products: [] });
    return Response.json(documents.find(d => d.site === site));
  };
}

test('one pin for all feeds, repeat-safe update and recovery from invalid local or upstream data', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'pc-scout-open-prices-'));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  const sync = (issue = '') => refreshWeek({ folder, revision, request: mockRequest(issue) });
  await sync();
  await sync();
  const latest = createMarket(folder).list();
  assert.equal(latest.total, 10);
  const path = join(folder, '2026-W52.json');
  const saved = readFileSync(path);
  for (const issue of ['license', 'url', 'amount', 'down', 'stale', 'early', 'baseline', 'corrupt', 'conflict']) {
    await assert.rejects(sync(issue));
    assert.deepEqual(readFileSync(path), saved);
  }
  writeFileSync(path, 'broken');
  const fallback = createMarket(folder).list();
  assert.equal(fallback.coverage.ignored, 1);
  assert.equal(fallback.total, 1000);
});

function futureWeek(n: number) {
  const week = n === 0 ? '2026-W53' : '2027-W' + String(n).padStart(2, '0');
  const monday = new Date(Date.UTC(2026, 11, 28 + n * 7)).toISOString().slice(0,10);
  return { week, monday };
}

test('bounded catch-up pins once, resumes after partial failure and reloads the running API across New Year', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2027-02-02T12:00Z'));
  const folder = mkdtempSync(join(tmpdir(), 'pc-scout-catchup-'));
  const app = Fastify();
  t.after(async () => { await app.close(); rmSync(folder, { force: true, recursive: true }); });
  registerMarket(app, folder);
  const page = async () => (await app.inject('/api/market')).json();
  assert.equal((await page()).coverage.through, '2026-12-27');

  let failure = true;
  const calls: string[] = [];
  const request: typeof fetch = async (url, init) => {
    calls.push(String(url));
    if (String(url) === 'https://api.github.com/repos/pricify-ai/pc-hardware-prices/git/ref/heads/main') {
      return Response.json({ object: { sha: revision } });
    }
    const week = String(url).includes('/latest/') ? 4 :
      String(url).includes('/W53/') ? 0 : Number(String(url).match(/2027\/W(\d+)/)?.[1]);
    const { week: label, monday } = futureWeek(week);
    return mockRequest(week === 3 && failure ? 'down' : '', label, monday)(url, init);
  };
  await assert.rejects(catchUp({ folder, request }), /Could not install 2027-W03.*2027-W04/);
  const saved = join(folder, '2027-W04.json');
  const first = statSync(saved, { bigint: true });
  assert.equal((await page()).coverage.through, '2027-01-31');
  assert.equal((await page()).coverage.retention.loaded, 1);
  assert.equal((await app.inject('/api/market/900000')).json().weeks.length, 1);
  assert.equal(calls.filter(url => url.includes('api.github.com')).length, 1);

  calls.length = 0;
  failure = false;
  const result = await catchUp({ folder, request });
  assert.deepEqual(result.installed.map(r => r.week), ['2027-W03', '2027-W02', '2027-W01']);
  assert.deepEqual(result.remaining, ['2026-W53']);
  assert.equal(calls.length, 35);
  assert.equal(result.installed[0]?.observations, 70);
  assert.equal((await page()).coverage.retention.loaded, 4);
  assert.deepEqual((await catchUp({ folder, request, revision })).installed.map(r => r.week), ['2026-W53']);
  assert.equal((await app.inject('/api/market/900000')).json().weeks.length, 5);
  calls.length = 0;
  const complete = await catchUp({ folder, request });
  assert.deepEqual([complete.installed, complete.remaining], [[], []]);
  assert.equal(calls.length, 2);
  assert.equal(statSync(saved, { bigint: true }).mtimeNs, first.mtimeNs);
  await assert.rejects(catchUp({ folder, request, revision: '../../bad' }), /Invalid price source revision/);
  assert.equal(calls.length, 2);
});

test('a late download cannot replace a newer publication for the same week', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'pc-scout-race-'));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  const ready = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const old = mockRequest();
  const request: typeof fetch = async (url, init) => {
    if (String(url).endsWith('pccase.live.json')) {
      ready.resolve();
      await resume.promise;
    }
    return old(url, init);
  };
  const late = refreshWeek({ folder, revision, request });
  await ready.promise;
  try {
    await refreshWeek({ folder, revision, request: mockRequest('newer') });
  } finally { resume.resolve(); }
  await assert.rejects(late, /Older price publication/);
  assert.equal(loadWeeks(folder).weeks.at(-1)?.feeds[0]?.generated, '2026-12-28T09:00:00Z');
});

test('invalid weeks do not evict good prices and older files retain overwrite protection outside the read window', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2027-08-01T12:00Z'));
  const folder = mkdtempSync(join(tmpdir(), 'pc-scout-retention-'));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  for (let n = 0; n < 27; n++) {
    const { week, monday } = futureWeek(n);
    await refreshWeek({ folder, revision, week, request: mockRequest('newer', week, monday) });
  }
  writeFileSync(join(folder, '2027-W27.json'), '{broken');
  const loaded = loadWeeks(folder);
  assert.equal(loaded.ignored, 1);
  assert.deepEqual(loaded.retention, { loaded: 26, omitted: 1, limit: 26 });
  assert.ok(!loaded.weeks.some(w => w.week === '2026-W53'));
  const { week, monday } = futureWeek(0);
  await assert.rejects(refreshWeek({ folder, revision, week, request: mockRequest('', week, monday) }),
    /Older price publication/);
});

import { automaticEnabled, AutomaticMarket } from '../src/market/automatic.js';
import { scheduleStore } from '../src/market/schedule.js';

test('automatic market checks are independently gated and fixture requests create no files or traffic', async t => {
  assert.equal(automaticEnabled({ PC_SCOUT_MODE: 'fixtures', PC_SCOUT_MARKET_AUTO: '1' }), false);
  assert.equal(automaticEnabled({ PC_SCOUT_MODE: 'live', PC_SCOUT_SCHEDULED: '1' }), false);
  assert.equal(automaticEnabled({ PC_SCOUT_MODE: 'live', PC_SCOUT_MARKET_AUTO: '1' }), true);
  const dir = mkdtempSync(join(tmpdir(), 'pc-market-off-'));
  const folder = join(dir, 'absent');
  const network = t.mock.method(globalThis, 'fetch', async () => { throw Error('no outbound calls'); });
  const app = Fastify();
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  registerMarket(app, folder);
  const response = (await app.inject('/api/market')).json();
  assert.deepEqual(response.updates, { state: 'off' });
  assert.equal(statSync(folder, { throwIfNoEntry: false }), undefined);
  assert.equal(network.mock.callCount(), 0);
});

test('two servers share one automatic check, reload a release and honor the next check after restart', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'pc-market-auto-'));
  const app = Fastify();
  const hour = 3_600_000;
  let now = Date.parse('2027-01-10T12:00:00Z');
  t.mock.method(Date, 'now', () => now);
  registerMarket(app, folder);
  const page = async () => (await app.inject('/api/market')).json();
  assert.equal((await page()).coverage.through, '2026-12-27');
  const week = futureWeek(0);
  const data = mockRequest('', week.week, week.monday);
  let calls = 0, offline = false;
  const request: typeof fetch = async (input, init) => {
    calls++;
    if (offline) throw new Error('private response text');
    if (String(input).startsWith('https://api.github.com/')) return Response.json({ object: { sha: revision } });
    return data(input, init);
  };
  const open = () => new AutomaticMarket(scheduleStore(folder), folder, request);
  let first = open();
  const second = open();
  t.after(async () => {
    await first.close(); await second.close(); await app.close();
    rmSync(folder, { force: true, recursive: true });
  });
  await Promise.all([first.tick(), first.tick(), second.tick()]);
  assert.equal(calls, 12);
  assert.equal(second.status().state, 'updated');
  assert.equal(second.status().installed, 1);
  assert.equal((await page()).coverage.through, '2027-01-03');
  await first.close();
  first = open();
  await first.tick();
  assert.equal(calls, 12);
  const good = first.status().succeeded;
  now += 24 * hour;
  offline = true;
  await first.tick();
  assert.equal(second.status().state, 'failed');
  assert.equal(second.status().next, now + hour);
  assert.equal(second.status().succeeded, good);
  assert.equal((await page()).coverage.through, '2027-01-03');
  assert.doesNotMatch(JSON.stringify(second.status()), /private|https:|sqlite/);
  now += hour;
  await second.tick();
  assert.equal(first.status().next, now + 2 * hour);
  now += 2 * hour;
  offline = false;
  await first.tick();
  assert.equal(second.status().state, 'current');
  assert.equal(second.status().failures, 0);
});

test('shutdown interrupts downloads and a stale process cannot advance a reclaimed release schedule', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'pc-market-stop-'));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  let now = 10_000_000;
  const request: typeof fetch = async (url, init) => new Promise((_, reject) =>
    init!.signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  const worker = new AutomaticMarket(scheduleStore(folder), folder, request, () => now);
  const pending = worker.tick();
  await worker.close();
  await pending;
  const reopened = scheduleStore(folder);
  try {
    assert.equal(reopened.read(now).state, 'interrupted');
    assert.equal(reopened.claim(now), false);
    now += 3_600_000;
    assert.equal(reopened.claim(now), true);
    reopened.progress(now, 1, 5);
    assert.equal(reopened.read(now + 301_000).state, 'interrupted');
    assert.equal(reopened.read(now + 301_000).remaining, 5);
    assert.equal(reopened.claim(now + 3_600_000), true);
    reopened.finish(now, now + 3_600_000, 'success', 0);
    assert.equal(reopened.read(now + 3_600_000).state, 'running');
    assert.throws(() => reopened.progress(now, 2, 4), /Superseded/);
  } finally { reopened.close(); }
});

test('weekly commands share publisher blocks, including a successful final quota request', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'pc-weekly-quota-'));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  let now = Date.parse('2027-01-10T00:00Z'), calls = 0;
  const reset = now + 7200_000;
  const request: typeof fetch = async (_url, init) => {
    assert.equal(init?.cache, 'no-store');
    calls++;
    return Response.json({ object: { sha: revision } }, { headers: {
      'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': String(reset / 1000),
    } });
  };
  const opts = { folder, request, now: () => now };
  await assert.rejects(catchUp(opts), /publication paused/);
  now = reset - 1;
  await assert.rejects(refreshWeek({ ...opts, revision }), /publication paused/);
  assert.equal(calls, 1);
  now++;
  await assert.rejects(refreshWeek({ ...opts, revision, request: async () => {
    calls++;
    return new Response(null, { status: 429, headers: {
      'Retry-After': new Date(now + 3600_000).toUTCString(),
      'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': String((now + 600_000) / 1000),
    } });
  } }), /429/);
  now += 3599_999;
  await assert.rejects(catchUp(opts), /publication paused/);
  assert.equal(calls, 2);
  now++;
  assert.equal((await refreshWeek({ ...opts, revision, request: mockRequest() })).changed, true);
});

test('weekly installs honor cache signals, reject partial responses and count concurrent copies once', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'pc-weekly-repeat-'));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  await assert.rejects(refreshWeek({ folder, revision, request: async () =>
    new Response('{}', { status: 206 }) }), /206/);
  const data = mockRequest();
  const request: typeof fetch = async (url, init) => {
    const response = await data(url, init);
    if (String(url).endsWith('rams.live.json')) response.headers.set('Age', '0');
    return response;
  };
  const results = await Promise.all([refreshWeek({ folder, request, revision }),
    refreshWeek({ folder, request, revision })]);
  assert.deepEqual(results.map(r => r.changed).sort(), [false, true]);
  assert.ok(results.every(r => r.cached));
  const stored = join(folder, '2026-W52.json');
  const before = statSync(stored, { bigint: true }).ino;
  assert.equal((await refreshWeek({ folder, revision, request: data })).changed, false);
  assert.equal(statSync(stored, { bigint: true }).ino, before);
});

import { DatabaseSync } from 'node:sqlite';
import { weeklyStatus } from '../src/market/schedule.js';

test('cache hits on the ref, manifest or feed never renew weekly verification', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'pc-weekly-cached-'));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  let now = Date.parse('2027-01-10T13:00Z');
  t.mock.method(Date, 'now', () => now);
  const latest = futureWeek(0);
  const data = mockRequest('', latest.week, latest.monday);
  let cache = 'feed', older = false;
  const request: typeof fetch = async (url, init) => {
    if (String(url).startsWith('https://api.github.com/')) {
      const response = Response.json({ object: { sha: revision } });
      if (cache === 'ref') response.headers.set('X-Cache', 'HIT');
      return response;
    }
    const response = await (older ? mockRequest() : data)(url, init);
    if (cache === 'manifest' && String(url).endsWith('/manifest.json')) {
      response.headers.set('Cache-Status', 'Origin; fwd=miss, edge; hit');
    }
    if (cache === 'feed' && String(url).endsWith('cpu.live.json')) response.headers.set('Age', '0');
    return response;
  };
  const worker = new AutomaticMarket(scheduleStore(folder), folder, request);
  t.after(() => worker.close());
  await worker.tick();
  assert.equal(worker.status().state, 'updated');
  assert.equal(worker.status().cached, true);
  assert.equal(worker.status().succeeded, null);
  assert.equal(worker.status().installed, 1);
  assert.equal(loadWeeks(folder).weeks.at(-1)?.week, latest.week);
  cache = '';
  now = worker.status().next;
  await worker.tick();
  const verified = now;
  assert.equal(worker.status().succeeded, verified);
  assert.equal(worker.status().cached, false);
  for (cache of ['ref', 'manifest']) {
    now = worker.status().next;
    await worker.tick();
    assert.equal(worker.status().state, 'current');
    assert.equal(worker.status().succeeded, verified);
    assert.equal(worker.status().cached, true);
    assert.equal(worker.status().installed, 0);
    assert.deepEqual(weeklyStatus(folder, now), worker.status());
  }
  older = true;
  now = worker.status().next;
  await worker.tick();
  assert.equal(worker.status().state, 'failed');
  assert.equal(worker.status().succeeded, verified);
});

test('partial catch-up preserves its checkpoint and honors a feed pause across both paths and restart', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'pc-weekly-partial-'));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  let now = Date.parse('2027-01-13T13:00Z');
  const deadline = now + 129_600_000;
  t.mock.method(Date, 'now', () => now);
  const calls: string[] = [];
  const request: typeof fetch = async (url, init) => {
    calls.push(String(url));
    if (String(url).startsWith('https://api.github.com/')) return Response.json({ object: { sha: revision } });
    const next = String(url).includes('/W53/') ? 0 : 1;
    if (!next && now < deadline && String(url).endsWith('/ecc.live.json')) {
      return new Response(null, { status: 503, headers: { 'Retry-After': '129600' } });
    }
    const { week, monday } = futureWeek(next);
    return mockRequest('', week, monday)(url, init);
  };
  const open = () => new AutomaticMarket(scheduleStore(folder), folder, request);
  const first = open();
  await first.tick();
  assert.equal(first.status().state, 'failed');
  assert.equal(first.status().next, deadline);
  assert.equal(first.status().succeeded, null);
  assert.equal(first.status().installed, 1);
  assert.equal(first.status().remaining, 1);
  await first.close();
  const count = calls.length;
  now = deadline - 1;
  assert.equal(weeklyStatus(folder, now).retryAfter, deadline);
  const second = open();
  t.after(() => second.close());
  await second.tick();
  await assert.rejects(refreshWeek({ folder, request, revision }), /paused/);
  assert.equal(calls.length, count);
  now++;
  await second.tick();
  assert.equal(second.status().retryAfter, null);
  assert.equal(second.status().installed, 1);
  assert.equal(second.status().remaining, 0);
  assert.equal(second.status().succeeded, now);
  assert.ok(!calls.slice(count).some(url => url.includes('/W01/')));
  assert.equal(loadWeeks(folder).retention.loaded, 2);
});

test('read-only weekly status covers manual pauses and preserves legacy reservations without assuming verification', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'pc-weekly-status-'));
  const folder = join(temp, 'market');
  t.after(() => rmSync(temp, { force: true, recursive: true }));
  const now = Date.parse('2027-01-01T11:00Z');
  assert.equal(weeklyStatus(folder, now).state, 'waiting');
  assert.equal(statSync(folder, { throwIfNoEntry: false }), undefined);
  const pause = new Response(null, { status: 403, headers: { 'Retry-After': '3600' } });
  await assert.rejects(refreshWeek({ folder, request: async () => pause, now: () => now }), /403/);
  assert.equal(weeklyStatus(folder, now).next, now + 3600_000);
  const db = new DatabaseSync(join(folder, '.market-writer.sqlite'));
  db.exec(`CREATE TABLE automatic_market (id INTEGER PRIMARY KEY, state TEXT, attempted INTEGER,
    succeeded INTEGER, next INTEGER, installed INTEGER, remaining INTEGER, failures INTEGER);
    INSERT INTO automatic_market VALUES(1,'current',2,3,4,0,0,0)`);
  db.close();
  assert.equal(weeklyStatus(folder, now).succeeded, null);
  const worker = scheduleStore(folder);
  t.after(() => worker.close());
  assert.equal(worker.read(now).succeeded, null);
  assert.equal(worker.read(now).attempted, 2);
  assert.equal(worker.claim(now), false);
  assert.equal(worker.claim(now + 3600_000), true);
});

test('pinned deep recovery uses full archive, bounded installs and a restart after interruption', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2028-02-01T12:00Z'));
  const folder = mkdtempSync(join(tmpdir(), 'pc-deep-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  let failed = true;
  let calls = 0;
  const request: typeof fetch = async (url, init) => {
    calls++;
    const num = Number(/2027\/W(\d+)/.exec(String(url))?.[1] ?? (String(url).includes('latest') ? 32 : 0));
    const { week, monday } = futureWeek(num);
    const response = await mockRequest(failed && num === 3 ? 'down' : '', week, monday)(url, init);
    response.headers.set('age', '10');
    return response;
  };
  const opts = { from: '2026-W40', through: '2027-W04', revision, folder, request };
  for (const override of [{revision: ''}, {through: '2027-W53'}, {from: '2027-W05'},
    {from: '2010-W10'}, {corrections: ['2027-W01@abc']}]) await assert.rejects(deepCatchUp({...opts,...override}));
  const plan = await deepCatchUp({...opts,preview:true});
  assert.deepEqual(plan.unsupported,['2026-W40']);
  assert.equal(plan.present.length, 12);
  assert.equal(plan.missing.length, 5);
  assert.equal(calls, 0);
  await assert.rejects(deepCatchUp(opts), (e: any) => {
    assert.equal(e.progress.requests, calls);
    return e.progress.installed.length === 1 && e.progress.remaining[0] === '2027-W03';
  });
  failed = false;
  const resumed = await deepCatchUp(opts);
  assert.equal(resumed.requests, 34);
  assert.equal(resumed.cached, true);
  assert.deepEqual(resumed.installed.map(w => w.delta.added), [70,70,70]);
  assert.deepEqual(resumed.remaining,['2026-W53']);
  assert.equal((await deepCatchUp(opts)).installed.length, 1);
  for (let n = 5; n <= 32; n++) await refreshWeek({ week: futureWeek(n).week, folder, revision, request });
  assert.equal(loadWeeks(folder).weeks.some(w => w.week === '2026-W53'), false);
  const { readIndexedWeek } = await import('../src/market/weekly-index/index.mjs');
  assert.equal(readIndexedWeek('2026-W53',{folder}).rows.length,10);
  const replay = await deepCatchUp(opts);
  assert.equal(replay.requests,0);
  assert.equal(replay.present.length,17);
  assert.deepEqual((await deepCatchUp({...opts,from:'2027-W33',through:'2027-W34'})).unsupported,
    ['2027-W34','2027-W33']);
});

test('deep recovery honors pauses and pinned correction scope, preserving prior bytes', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2027-02-01T12:00Z'));
  const folder = mkdtempSync(join(tmpdir(), 'pc-deep-pause-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const { week, monday } = futureWeek(0);
  let now = Date.now(), attempts = 0;
  const opts = { from: week, through: week, revision, folder, now: () => now };
  const paused = async () => { attempts++; return new Response(null,{ status:429,headers:{'retry-after':'60'} }); };
  await assert.rejects(deepCatchUp({...opts,request:paused}));
  await assert.rejects(deepCatchUp({...opts,request:paused}));
  assert.equal(attempts,1);
  now += 60000;
  const data = mockRequest('',week,monday);
  const matches = await Promise.all([1,2].map(() => deepCatchUp({...opts, request:data})));
  assert.equal(matches.flatMap(r => r.installed).length,1);
  const bytes = readFileSync(join(folder,week+'.json'));
  const digest = createHash('sha256').update(bytes).digest('hex');
  const pin = 'b'.repeat(40);
  const request: typeof fetch = (url, init) => mockRequest('newer',week,monday)(String(url).replace(pin,revision),init);
  const correction = { ...opts, revision:pin, corrections:[week+'@'+digest], request };
  await assert.rejects(deepCatchUp({...correction,corrections:[week+'@'+'0'.repeat(64)]}),/base changed/);
  const fixed = await deepCatchUp(correction);
  assert.deepEqual(fixed.installed[0].delta,{ added:0, corrected:0, withdrawn:0, unchanged:70 });
  assert.deepEqual(readFileSync(join(folder,'.prior-'+week+'-'+digest+'.json')),bytes);
  assert.equal((await deepCatchUp(correction)).requests,0);
  writeFileSync(join(folder,week+'.json'),'broken');
  assert.equal((await deepCatchUp(opts)).blocked[0].week,week);
});
