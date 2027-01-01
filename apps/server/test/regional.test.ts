import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { registerMarket } from '../src/market/index.js';
import { regionalArchive } from '../src/market/regional/routes.js';

test('four pinned CostInflation files reconcile ZIP overlaps exactly without amplifying price points', () => {
  const query = regionalArchive();
  const { total, observations, regionalObservations, coverage } = query({});
  assert.deepEqual([total, observations, regionalObservations], [1450, 24478, 174874]);
  assert.deepEqual([coverage.sourceRows, coverage.duplicates, coverage.unknownCapacity], [262653, 87779, 5509]);
  assert.equal(coverage.regionalObservations + coverage.duplicates, coverage.sourceRows);
  assert.equal(coverage.dates.length, 37);
  assert.equal(Object.keys(coverage.markets).length, 12);
  const sources = { ram: 0, ssd: 0, hdd: 0, storage: 0 };
  const seen = new Set<string>();
  let missing = 0;
  for (let offset = 0; offset < total; offset += 25) {
    const page = query({ offset });
    assert.equal(page.items.length, 25);
    for (const item of page.items) {
      assert.ok(!seen.has(item.title));
      seen.add(item.title);
      const points = new Set<string>();
      for (const p of item.history) {
        const key = p.date + '/' + p.cents;
        assert.ok(!points.has(key));
        points.add(key);
        assert.deepEqual([...new Set(Object.values(p.provenance).flat())].sort(), p.zips);
        sources[item.category] += p.provenance[item.category]!.length;
        sources.storage += p.provenance.storage.length;
        if (!item.capacity) missing += p.zips.length;
      }
    }
  }
  assert.deepEqual(sources, { ram: 19705, ssd: 108196, hdd: 12765, storage: 121987 });
  assert.equal(missing, coverage.unknownCapacity);
  assert.equal(seen.size, total);
});

test('local API searches package prices by date, title and ZIP without inferring offers or fresh availability', async t => {
  const app = Fastify();
  t.after(() => app.close());
  const network = t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected request'); });
  registerMarket(app, null);
  const path = '/api/market/regional?';
  const kit = 'q=DDR5+2%C3%9716GB+FF4D532G6000HC30DC01&category=ram';
  const result = (await app.inject(path + kit + '&date=2026-07-16&zip=63105')).json();
  assert.deepEqual([result.total, result.observations, result.regionalObservations], [1, 1, 1]);
  const item = result.items[0];
  assert.deepEqual(item.capacity, [32, 'GB']);
  assert.equal(item.low, 48999);
  assert.deepEqual(item.history, [{ date: '2026-07-16', cents: 48999, zips: ['63105'], provenance: { ram: ['63105'], storage: [] } }]);
  for (const field of ['id', 'seller', 'available', 'verified', 'url']) assert.ok(!(field in item));
  const all = (await app.inject(path + kit)).json();
  assert.equal(all.observations, 29);
  assert.equal(all.regionalObservations, 347);
  assert.equal((await app.inject(path + kit + '&date=2026-08-11')).json().total, 0);
  const unresolved = (await app.inject(path + 'q=KSM56R46BD4PMI')).json().items;
  assert.equal(unresolved.find((row: { title: string }) => row.title.startsWith('KlNGST0N')).capacity, null);
  assert.equal(network.mock.callCount(), 0);
});

test('bad filters are rejected and regional prices stay out of the weekly archive', async t => {
  const app = Fastify();
  t.after(() => app.close());
  registerMarket(app, null);
  for (const field of ['offset=-1', 'date=2027-01-01', 'zip=12345', 'q=' + 'a'.repeat(121), 'category=whole-pc']) {
    assert.equal((await app.inject('/api/market/regional?' + field)).statusCode, 400);
  }
  const page = (await app.inject('/api/market/regional?category=ssd&order=low')).json();
  assert.deepEqual([page.total, page.observations, page.regionalObservations], [1053, 18971, 138802]);
  const lows = page.items.map((r: { low: number }) => r.low);
  assert.deepEqual(lows, [...lows].sort((a, b) => a - b));
  assert.equal((await app.inject('/api/market')).json().coverage.observations, 68376);
});
