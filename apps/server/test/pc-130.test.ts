import assert from 'node:assert/strict';
import test from 'node:test';
import { extractPcSpecs, SYSTEM_TYPES } from '@pc-scout/core';

test('all system types retain configured components independently of options, multiple drives and graphics', () => {
  assert.equal(SYSTEM_TYPES.length, 19);
  for (const systemType of SYSTEM_TYPES) {
    const { specs } = extractPcSpecs({ systemType, title: 'Refurbished unit, damaged display',
      structured: { 'configured.integratedGpu': 'I-100', 'configured.discreteGpu': 'D-101',
        'configured.storage.2': 'Disk-2', 'configured.storage.1': 'SSD-1', 'optional.storage': 'Disk-3',
        'optional.memory': '32GB DDR5', 'absent.memory': true } });
    assert.equal(specs.systemType, systemType);
    assert.deepEqual(specs.configuration?.storage?.installed, ['SSD-1','Disk-2']);
    assert.deepEqual(specs.configuration?.storage?.options, ['Disk-3']);
    assert.equal(specs.configuration?.memory?.state, 'absent');
    assert.equal(specs.memory, undefined);
    assert.deepEqual(specs.configuration?.integratedGpu?.installed, ['I-100']);
    assert.deepEqual(specs.configuration?.discreteGpu?.installed, ['D-101']);
    assert.equal(specs.configuration?.cpu, undefined);
  }
});

test('barebones exclusions and options do not populate the scalar configuration or certify conflicts', () => {
  const unit = extractPcSpecs({ title: 'Barebones mini PC no RAM, up to 2TB SSD', systemType: 'barebones' }).specs;
  assert.equal(unit.configuration?.memory?.state, 'absent');
  assert.equal(unit.configuration?.storage?.state, 'optional');
  assert.equal(unit.storageTotalGB, undefined);
  const conflict = extractPcSpecs({ title: 'RAM removed', structured: { 'configured.memory': 'KIT-32' } }).specs;
  assert.equal(conflict.configuration?.memory?.state, 'disputed');
});

import { configurationCoverage, systemPublications } from '../src/components/systems/report.js';
test('configuration counts keep all types and publication denominators independent', () => {
  const rows = configurationCoverage(SYSTEM_TYPES.map(systemType =>
    extractPcSpecs({ title: 'No RAM', systemType, structured: { 'configured.cpu': 'X-1', 'optional.storage': 'Y-1' } }).specs));
  assert.equal(rows.length, 20);
  assert.equal(rows.at(-1)?.fraction, null);
  assert.ok(rows.slice(0,19).every(row => row.records === 1 && row.configured === 1 &&
    row.unknown === 5 && row.absent === 1 && row.optional === 1 && row.options === 1));
  const data = systemPublications();
  assert.deepEqual([data.techapi.records, data.techapi.bases, data.techapi.variantRows], [6514, 5775, 1922]);
  assert.deepEqual(data.certifications.map(c => c.records), [1870, 452]);
  for (const entry of data.certifications) {
    assert.equal(Object.values(entry.byPublishedType).reduce((n, v) => n + v, 0), entry.records);
    assert.equal(entry.configurationIds, entry.records);
  }
  assert.equal(data.automaticJoins, 0);
});

import { normalizeListing } from '@pc-scout/core';
import { Ledger } from '../src/inventory/ledger.js';
import { at, sources, run } from './valuation-fixture.js';
import { configurationHistory } from '../src/components/systems/history.js';

test('history orders late delivery, keeps mixed configurations and never invents a removal', () => {
  const db = new Ledger(':memory:', sources);
  try {
    for (const day of [3, 1, 2]) {
      const event = run('r' + day, {}, at + day * 86400000);
      const listing = normalizeListing({ title: 'Barebones PC', systemType: 'barebones', price: 210,
        url: 'https://shop.merchant.org/pc', externalId: 'pc', condition: 'seller refurbished',
        structured: day === 3 ? { 'absent.memory': true } :
          { 'configured.storage.1': 'DRIVE-' + day, 'configured.storage.2': 'SSD-1',
            'configured.memory': 'RAM-' + day } },
        { kind: 'pc', provider: { id: 'shop', name: 'Shop', tier: 'T4', region: 'US' } })!;
      listing.fetchedAt = new Date(event.startedMs).toISOString();
      event.kind = 'pc';
      event.batches.set('shop', [listing]);
      assert.equal(db.record(event).observed, 1);
    }
    const rows = db.history(1).items;
    const history = configurationHistory(rows);
    assert.deepEqual(history.map(row => row.observationId), [2, 3, 1]);
    assert.deepEqual(history[1]!.changes.map(c => c.reason), ['reported_replacement', 'reported_replacement']);
    assert.deepEqual(history[2]!.changes.map(c => c.reason), ['reported_absent','unreported']);
    assert.throws(() => configurationHistory([...rows, rows[0]!]));
    assert.doesNotMatch(JSON.stringify(history), /price|stock|amount/);
    assert.equal(db.summary().observations, 3);
  } finally { db.close(); }
});
