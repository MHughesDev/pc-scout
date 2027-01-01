import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { lookupPciId } from '@pc-scout/core';
import { loadPci, pciPath, pciRelease, preparePci } from '../src/components/pci-snapshot.js';

test('all pinned PCI tuples reconcile, with missing subsystem vendors held out', () => {
  const index = loadPci();
  const kinds = { vendor: 0, device: 0, subsystem: 0, generic_subsystem: 0 };
  let matched = 0, missing = 0;
  for (const [id, row] of index.records) {
    assert.ok(row);
    kinds[row.kind]++;
    const outcome = lookupPciId(index, id);
    if (outcome.status === 'matched') matched++;
    else {
      assert.equal(outcome.status, 'unknown');
      assert.equal(row.kind, 'subsystem');
      assert.equal(index.records.has(id.split(':')[2]!), false);
      missing++;
    }
  }
  assert.deepEqual(kinds, { vendor: 2529, device: 22193, subsystem: 18334, generic_subsystem: 0 });
  assert.deepEqual([matched, missing, index.conflicts], [43006, 50, 0]);
  assert.deepEqual(index.records.get('10de:2684'), {
    id: '10de:2684', name: 'AD102 [GeForce RTX 4090]', line: 13728, kind: 'device',
  });
  assert.equal(lookupPciId(index, '109e:036e:0000:0001').status, 'unknown');
});

test('rejects missing, reordered, damaged and unreviewed releases before exposing a name', () => {
  const parts = Array.from({ length: pciRelease.parts }, (_, i) => readFileSync(pciPath(i)));
  assert.throws(() => loadPci(parts.slice(1)), /partitions/);
  assert.throws(() => loadPci([...parts].reverse()), /checksum/);
  assert.throws(() => preparePci(Buffer.concat(parts)), /Unreviewed/);
  parts[0]![10] = 0;
  assert.throws(() => loadPci(parts), /checksum/);
});
