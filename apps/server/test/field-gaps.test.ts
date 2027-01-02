import Fastify from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { observation } from '../src/inventory/observation.js';
import { Ledger } from '../src/inventory/ledger.js';
import { registerInventory } from '../src/inventory/routes.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PART_CATEGORIES, hardwareFields, normalizeListing, type PartCategory } from '@pc-scout/core';
import { fieldCounter } from '../src/inventory/field-gaps.js';

const provider = { id: 'audit', name: 'Audit', tier: 'T1', region: 'US' } as const;
function example(category: PartCategory, structured: Record<string, boolean | string | number> = {}, title = 'Test') {
  return normalizeListing({ title, structured, category, externalId: 'a', url: 'https://192.0.2.1/a', price: 20 },
    { kind: 'part', provider })!;
}

test('all 31 categories have exact denominators with no percentage on empty input', () => {
  assert.equal(PART_CATEGORIES.length, 31);
  for (const category of PART_CATEGORIES) {
    const counter = fieldCounter(category);
    assert.equal(counter.report().rawRate, null);
    assert.equal(counter.report().eligibleRate, null);
    counter.record(example(category));
    const summary = counter.report();
    assert.equal(summary.slots, Object.keys(hardwareFields(category)).length);
    assert.equal(summary.slots, summary.eligible + summary.unknown + summary.inapplicable);
    assert.equal(summary.present, 0, category);
    for (const row of summary.fields) assert.equal(row.eligibleRate, row.eligible ? 0 : null);
  }
});

test('explicit false and zero are present, disputed, inferred and unattributed values are withheld', () => {
  const counter = fieldCounter('motherboard');
  const values = { 'motherboard.wifi': false, 'motherboard.freeM2Slots': 0 };
  counter.record(example('motherboard', values));
  const guessed = example('motherboard', values);
  guessed.provenance!['motherboard.wifi']!.source = 'inferred';
  delete guessed.provenance!['motherboard.freeM2Slots'];
  counter.record(guessed);
  counter.record(example('motherboard', { 'motherboard.wifi': true, 'Wi-Fi': false }));
  const fields = counter.report().fields;
  const wifi = fields.find(f => f.key === 'motherboard.wifi')!;
  assert.equal(wifi.present, 1);
  assert.equal(wifi.byOrigin.structured.present, 1);
  assert.equal(wifi.conflicting, 1);
  assert.equal(fields.find(f => f.key === 'motherboard.freeM2Slots')?.present, 1);
  const generation = fields.find(f => f.key === 'motherboard.wifiStandard')!;
  assert.deepEqual([generation.inapplicable, generation.unknown, generation.eligibleRate], [1, 2, null]);
});

test('conditional spindle speed uses a distinct population from all drive slots', () => {
  const counter = fieldCounter('storage');
  for (const text of ['1TB HDD 7200 RPM', '1TB HDD', '1TB SATA SSD', '1TB drive', 'NVMe 7200 RPM']) {
    counter.record(example('storage', {}, text));
  }
  const rpm = counter.report().fields.find(f => f.key === 'storage.rpm')!;
  assert.deepEqual([rpm.present, rpm.missing, rpm.unknown, rpm.inapplicable, rpm.conflicting], [1, 1, 1, 2, 1]);
  assert.equal(rpm.eligibleRate, 1 / 2);
  assert.equal(rpm.rawRate, 1 / 5);
  assert.equal(rpm.byOrigin.title.present, 1);
});

test('structured key supply, valid extraction and persisted evidence reconcile without retaining rejected text', () => {
  const counter = fieldCounter('memory');
  const complete = observation(example('memory', { 'memory.modules': 2 }))!.snapshot;
  const invalid = observation(example('memory', { 'memory.modules': 'secret-rejected-value', 'operator-key': 'x' }))!.snapshot;
  const missing = observation(example('memory'))!.snapshot;
  const old = { ...complete, supply: undefined };
  const lost = { ...complete, specs: { ...complete.specs, attributes: {} } };
  assert.doesNotMatch(JSON.stringify(invalid), /secret-rejected-value|operator-key/);
  for (const row of [complete, invalid, missing, old, lost]) counter.record(JSON.parse(JSON.stringify(row)));
  const field = counter.report().fields.find(f => f.key === 'memory.modules')!;
  assert.deepEqual(field.supply, { measured: 4, supplied: 3, extracted: 2, stored: 1 });
  assert.equal(field.present, 2); // old observations still contribute direct stored evidence
});

test('clipped inputs do not create false upstream gaps or alter public search DTOs', () => {
  const items = Object.fromEntries(Array.from({ length: 256 }, (_, i) => ['ignore' + i, true]));
  const listing = example('memory', { ...items, 'memory.modules': 2 });
  const counter = fieldCounter('memory');
  assert.ok(!JSON.stringify(listing).includes('supplied'));
  const snapshot = observation(listing)!.snapshot;
  counter.record(snapshot);
  assert.equal(counter.report().fields.find(f => f.key === 'memory.modules')!.supply.measured, 0);
  assert.deepEqual(snapshot.supply?.supplied, []);
});

test('provider and category field reports reconcile beyond a matrix page after restart and reject changed cutoffs', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'field-audit-'));
  const open = () => new Ledger(join(dir, 'local.sqlite'), new Set(['audit','second']));
  let db = open();
  const app = Fastify();
  t.after(async () => { await app.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  function write(id: string, count: number, providerId: string) {
    const startedMs = Date.now();
    const rows = Array.from({ length: count }, (_, i) => {
      const item = example('memory', { 'memory.modules': 2, 'memory.ecc': false }, 'private-title');
      item.externalId = id + i;
      item.provider = { ...item.provider, id: providerId };
      return item;
    });
    db.record({ id, kind:'part', mode:'live', startedMs, finishedMs:Date.now(), outcome:'completed',
      providers:[{ providerId, name:providerId, tier:'T1',cost:'free_open', state:'done', pages:1,
        fetched:count, kept:count, elapsedMs:1 }], batches:new Map([[providerId,rows]]) });
  }
  write('initial', 31, 'audit');
  write('more', 7, 'second');
  db.close();
  db = open();
  registerInventory(app,db,null);
  const health = (await app.inject('/api/collection/health')).json();
  const get = (filter = {}) => app.inject({ method:'GET',url:'/api/collection/field-gaps',
    query:{ category:'memory',token:health.matrixToken,...filter } });
  const all = await get();
  assert.equal(all.statusCode, 200);
  assert.doesNotMatch(all.body, /private-title|192\.0\.2\.1/);
  assert.equal(all.json().asOfMs, health.asOfMs);
  assert.equal(all.json().listings, 38);
  const source = (await get({provider:'audit'})).json();
  assert.equal(source.listings, 31);
  assert.equal(source.fields.find((r: { key:string }) => r.key==='memory.ecc').supply.stored, 31);
  assert.equal((await get({category:'pc'})).statusCode,400);
  assert.equal((await get({provider:'none'})).json().eligibleRate,null);
  write('update', 1, 'audit');
  assert.equal((await get()).statusCode,409);
});
