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
