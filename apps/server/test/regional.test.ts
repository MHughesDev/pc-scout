import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { registerMarket } from '../src/market/index.js';
import { regionalArchive } from '../src/market/regional/routes.js';

test('five pinned CostInflation files reconcile ZIP overlaps exactly without amplifying price points', () => {
  const query = regionalArchive();
  const { total, observations, regionalObservations, coverage } = query({});
  assert.deepEqual([total, observations, regionalObservations], [1480, 25180, 179620]);
  assert.deepEqual([coverage.sourceRows, coverage.duplicates, coverage.unknownCapacity], [403262, 223642, 5509]);
  assert.equal(coverage.regionalObservations + coverage.duplicates, coverage.sourceRows);
  assert.deepEqual([coverage.rejected, coverage.outOfScope], [28, 1720414]);
  assert.equal(coverage.sources.panel.rows + coverage.rejected + coverage.outOfScope, coverage.sources.panel.publicationRows);
  assert.equal(coverage.dates.length, 37);
  assert.equal(Object.keys(coverage.markets).length, 12);
  const sources = { ram: 0, ssd: 0, hdd: 0, storage: 0, panel: 0 };
  const seen = new Set<string>();
  let missing = 0;
  for (let offset = 0; offset < total; offset += 25) {
    const page = query({ offset });
    assert.equal(page.items.length, Math.min(25, total - offset));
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
        sources.panel += p.provenance.panel.length;
        if (!item.capacity) missing += p.zips.length;
      }
    }
  }
  assert.deepEqual(sources, { ram: 19705, ssd: 108196, hdd: 12765, storage: 121987, panel: 140609 });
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
  assert.deepEqual(item.history, [{ date: '2026-07-16', cents: 48999, zips: ['63105'], provenance: { ram: ['63105'], storage: [], panel: [] } }]);
  for (const field of ['id', 'seller', 'available', 'verified', 'url']) assert.ok(!(field in item));
  const all = (await app.inject(path + kit)).json();
  assert.equal(all.observations, 32);
  assert.equal(all.regionalObservations, 383);
  const overlap = (await app.inject(path + kit + '&date=2026-07-23&zip=63105')).json();
  assert.equal(overlap.regionalObservations, 1);
  assert.deepEqual(overlap.items[0].history[0].provenance, { ram: ['63105'], storage: [], panel: ['63105'] });
  const extension = (await app.inject(path + kit + '&date=2026-08-11&zip=63105')).json();
  assert.deepEqual(extension.items[0].history, [{ date: '2026-08-11', cents: 48999, zips: ['63105'],
    provenance: { ram: [], storage: [], panel: ['63105'] } }]);
  assert.equal((await app.inject(path + kit + '&date=2026-08-14')).json().total, 0);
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

test('supplement adds eight DDR5 days while withholding systems and leaving storage prices unchanged', () => {
  const query = regionalArchive();
  const ram = query({ category: 'ram' });
  assert.deepEqual([ram.total, ram.observations, ram.regionalObservations], [256, 3474, 24451]);
  const days = ram.coverage.dates.slice(29).map(date => query({ category: 'ram', date }));
  assert.ok(days.length === 8 && days.every(d => d.observations > 0));
  assert.equal(days.reduce((n, d) => n + d.observations, 0), 702);
  assert.equal(days.reduce((n, d) => n + d.regionalObservations, 0), 4746);
  for (const q of ['TERRAMASTER F8', 'MINISFORUM DeskMini', 'GEEKOM A8', 'Asustor Lockerstor']) {
    assert.equal(query({ q, category: 'ram' }).total, 0);
  }
  const hdd = query({ category: 'hdd' });
  assert.deepEqual([hdd.total, hdd.observations, hdd.regionalObservations], [171, 2735, 16367]);
  const shared = query({ category: 'hdd', date: '2026-07-25' }).items[0]!.history[0]!;
  assert.equal(shared.zips.length, shared.provenance.panel.length);
  assert.ok(shared.provenance.storage.some(zip => shared.provenance.hdd!.includes(zip)));
});
