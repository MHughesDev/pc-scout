import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { createMarket, registerMarket } from '../src/market/index.js';
import { refreshWeek, loadWeeks } from '../src/market/refresh.mjs';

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
function mockRequest(issue = ''): typeof fetch {
  const documents = ['cpu', 'hdd', 'psu', 'rams', 'rtx', 'ssd', 'vga', 'ecc', 'motherboards', 'pccase'].map((name, index) => {
    const site = name + '.live';
    const bad = index === 9;
    const dates = Array.from({ length: 7 }, (_, i) => '2026-12-' + (21 + i));
    return {
      dataset: 'Pricify weekly PC hardware prices', license: bad && issue === 'license' ? 'unspecified' : 'CC BY 4.0',
      attribution: 'Pricify (pricify.ai)', currency: 'USD', timezone: 'America/New_York',
      site, week: '2026-W52', generated: issue === 'early' ? '2026-12-28T04:59:59Z' :
        issue === 'stale' ? '2026-12-28T05:00:00Z' : '2026-12-28T07:00:00Z', from: dates[0], to: dates[6],
      products: [{
        product_id: 900000 + index, name: 'Test item', maker: 'Lab', part_number: 'ABC', upc: null,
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
    if (url.pathname === root + 'latest/manifest.json') return Response.json(manifest);
    assert.ok(url.pathname.startsWith(root + 'data/2026/W52/json/'));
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
  for (const issue of ['license', 'url', 'amount', 'down', 'stale', 'early', 'baseline', 'corrupt']) {
    await assert.rejects(sync(issue));
    assert.deepEqual(readFileSync(path), saved);
  }
  writeFileSync(path, 'broken');
  const fallback = createMarket(folder).list();
  assert.equal(fallback.coverage.ignored, 1);
  assert.equal(fallback.total, 1000);
});
