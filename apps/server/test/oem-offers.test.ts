import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computerReferences, manufacturer } from '../src/inventory/oem-offers/manufacturers.js';

test('four manufacturer profiles have US references, independent of orderable offers', () => {
  const data = computerReferences();
  assert.deepEqual(data.map(r => [r.certificationIds,r.modelLabels]), [[153,148],[192,185],[489,462],[6,6]]);
  for (const row of data) assert.equal(manufacturer(row.source).region,'US');
  assert.throws(() => manufacturer('dell-outlet'));
});
