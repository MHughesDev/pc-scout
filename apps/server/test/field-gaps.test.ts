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

import { observation } from '../src/inventory/observation.js';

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
