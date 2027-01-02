import test from 'node:test';
import assert from 'node:assert/strict';
import { localServer } from '../src/access.js';
import { hddIndex, readEdition, readSupplement, registerHddIndex } from '../src/market/hddhunt/routes.js';
import { registerMarket } from '../src/market/index.js';
import { bundledOverlap } from '../src/market/hddhunt/overlap.js';
import { loadStorage } from '../src/market/storage/store.js';

const report = hddIndex();
const { coverage } = report({})!;
const all = coverage.dates.flatMap(date => report({ date })!.items);
const find = (date: string, tb: number) => all.find(r => r.date === date && r.tb === tb)!;

test('dated records, not the latest alias or alternate curve, define the US HDD price index', () => {
  assert.deepEqual([coverage.dates.length, coverage.missing.length, coverage.cells, coverage.medians], [120, 18, 1320, 1287]);
  assert.deepEqual([coverage.preGuard, coverage.ambiguous, coverage.earlierUpdates, coverage.repeated], [99, 2, 103, 3]);
  assert.deepEqual([coverage.labels, coverage.distinctPicks, coverage.conflicts], [88, 1317, 3]);
  assert.equal(new Set(all.map(row => row.date + '/' + row.tb)).size, 1320);
  const row = find('2027-01-01', 4);
  // Source rounds 28.435 to 28.43. Preserve the published cents.
  assert.deepEqual([row.price, row.low, row.median, row.n, row.listings], [11374, 2843, 6806, 117, 281]);
  assert.deepEqual([row.lowChange, row.medianChange], [0, 10]);
  assert.equal(row.updated, '2027-01-01T09:26:40.409017+00:00');
  assert.equal(coverage.committed, '2027-01-01T13:16:25Z');
  assert.equal(coverage.license, 'CC BY 4.0');
});

test('withhold conflicting and stale lows, preserve independent median deltas and never bridge absent days', () => {
  assert.deepEqual(all.filter(r => r.curve !== null).map(r => [r.date, r.tb, r.low, r.curve]), [
    ['2026-08-17', 6, 2633, 2600], ['2026-08-17', 8, 3237, 3460], ['2026-08-17', 16, 3448, 3611],
  ]);
  assert.deepEqual([coverage.lowComparisons, coverage.medianComparisons], [1076, 1210]);
  for (const row of all) {
    const priorDay = new Date(Date.parse(row.date) - 86_400_000).toISOString().slice(0, 10);
    const prior = find(priorDay, row.tb);
    if (!prior || prior.flags.length || row.flags.length) assert.equal(row.lowChange, null);
    else assert.equal(row.lowChange, row.low - prior.low);
    if (prior?.median == null || row.median == null) assert.equal(row.medianChange, null);
    else assert.equal(row.medianChange, row.median - prior.median);
  }
  assert.equal(find('2026-11-24', 10).medianHold, 'Missing prior day');
  assert.ok(find('2026-12-16', 16).flags.includes('Multiple capacity claims'));
  assert.equal(find('2026-12-17', 16).lowChange, null);
  assert.notEqual(find('2026-12-16', 16).medianChange, null);
  assert.ok(all.every(r => !('seller' in r) && !('productId' in r)));
});

test('shared daily tiers in the bundled storage data cannot establish offer identity', () => {
  const overlap = new Set<string>(), amazon = new Set<string>();
  let sameAsk = 0;
  for (const row of loadStorage(null).rows) {
    if (row.category !== 'hdd') continue;
    const tier = find(row.date, row.gb / 1000);
    if (!tier) continue;
    const key = row.date + '/' + tier.tb;
    overlap.add(key);
    if (row.seller === 'Amazon') {
      amazon.add(key);
      if (tier.price === row.cents) sameAsk++;
    }
  }
  assert.deepEqual([overlap.size, amazon.size, sameAsk], [200, 144, 0]);
  const { meta } = loadStorage(null);
  assert.deepEqual(coverage.overlap, { storageDigest: meta.digest, storageCutoff: meta.through,
    shared: overlap.size, amazon: amazon.size, sameAsk });
  assert.equal(bundledOverlap(all.filter(r => r.date <= '2026-08-20'))?.shared, 0);
  assert.equal(bundledOverlap(all, () => { throw new Error('offline'); }), null);
  assert.deepEqual([coverage.cutoff, coverage.withheldLow, coverage.withheldMedian], ['2027-01-01', 244, 110]);
  assert.deepEqual(coverage.missing, [
    '2026-08-26', '2026-09-03', '2026-09-12', '2026-09-23',
    ...Array.from({ length: 7 }, (_, i) => '2026-10-' + (18 + i)),
    ...Array.from({ length: 7 }, (_, i) => '2026-11-' + (17 + i)),
  ]);
});

test('damaged source and malformed date, coverage, price, tier and sample fields fail closed', () => {
  assert.throws(() => readEdition(Buffer.from('bad')), /checksum/);
  const source = readEdition();
  for (const change of [
    d => { d.days.pop(); }, d => { d.days[0].date = '2026-02-31'; }, d => { d.days[1].date = d.days[0].date; },
    d => { d.days[2].tiers.pop(); }, d => { d.days[0].tiers[0][0] = 6; }, d => { d.days[0].tiers[0][1] += 500; },
    d => { d.days[4].tiers[0][4] = 1; }, d => { d.days[4].tiers[0][4] = 50000; },
    d => { d.days[4].tiers[0][7] = '2030-01-01T12:00:00.00+00:00'; }, d => { d.license = 'other'; },
  ] as ((d: typeof source) => void)[]) {
    const copy = structuredClone(source);
    change(copy);
    assert.throws(() => hddIndex(copy), /Invalid HDDHunt/);
  }
});

test('the protected API scopes historical tiers without silently replacing a missing date', async t => {
  const app = localServer();
  t.after(() => app.close());
  registerHddIndex(app);
  registerMarket(app, null);
  const get = (query: string) => app.inject('/api/market/hdd-index?' + query);
  const page = await get('');
  assert.equal(page.statusCode, 200);
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.equal(page.json().items.length, 11);
  const first = (await get('tier=16')).json(), second = (await get('tier=16&offset=25')).json();
  assert.equal(first.total, 120);
  assert.equal(new Set([...first.items, ...second.items].map(r => r.date)).size, 50);
  assert.equal((await get('date=2026-08-26')).statusCode, 404);
  for (const query of ['offset=-1', 'tier=5', 'date=20270101', 'date=2027-01-01&tier=4']) {
    assert.equal((await get(query)).statusCode, 400);
  }
});

test('same-day republication preserves 11 previous tiers without changing any selected day', () => {
  const superseded = all.filter(r => r.superseded);
  assert.equal(superseded.length, 11);
  assert.ok(superseded.every(r => r.date === coverage.revision.date && r.tb === r.superseded!.tb));
  assert.deepEqual(superseded.filter(r => r.low !== r.superseded!.low)
    .map(r => [r.tb, r.superseded!.low, r.low]), [[18, 2772, 3050], [22, 3177, 3161]]);
  assert.equal(superseded.filter(r => r.listings !== r.superseded!.listings).length, 4);
  assert.equal(superseded.filter(r => r.title !== r.superseded!.title).length, 1);
  assert.equal(superseded.filter(r => r.updated !== r.superseded!.updated).length, 10);
  const picks = new Set([...all, ...superseded.map(r => r.superseded!)].map(r => [r.title, r.price, r.updated].join('/')));
  assert.equal(picks.size, 1327);
  assert.equal(report({ tier: 18 })!.total, 120);
  assert.equal(report({ tier: 18 })!.curveSummary, undefined);
});

test('publisher summaries follow the published curve even where the dated low differs', () => {
  assert.equal(coverage.dates.filter(date => report({ date })!.curveSummary!.median16Plus !== null).length, 117);
  assert.deepEqual(report({ date: '2026-08-17' })!.curveSummary, {
    date: '2026-08-17', minTb: 4, min: 2380, maxTb: 16, max: 3611, median16Plus: null,
  });
  assert.equal(report({})!.curveSummary!.median16Plus, 5234);
  assert.throws(() => readSupplement(Buffer.from('bad')), /checksum/);
  for (const mutate of [
    s => { s.headlines.pop(); }, s => { s.headlines[0][4] = 3448; },
    s => { s.revision.previous[0].tb = 8; }, s => { s.revision.replacement.json = '0'.repeat(64); },
    s => { s.revision.original.committed = s.revision.replacement.committed; },
  ] as ((s: ReturnType<typeof readSupplement>) => void)[]) {
    const supplement = readSupplement();
    mutate(supplement);
    assert.throws(() => hddIndex(readEdition(), supplement), /Invalid HDDHunt/);
  }
});
