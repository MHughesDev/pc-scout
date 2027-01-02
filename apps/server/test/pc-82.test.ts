import assert from 'node:assert/strict';
import test from 'node:test';
import { inventory } from '../src/components/audit/inventory.js';
import { loadReferences } from '../src/components/snapshot.js';

const rows = loadReferences();
test('PC-82 preserves literal labels and source-scoped model IDs', () => {
  const groups = inventory(rows);
  assert.equal(groups.reduce((n,g) => n + g.rows, 0), 18552);
  assert.equal(groups.reduce((n,g) => n + g.missingMaker, 0), 154);
  const laptops = groups.find(g => g.group === 'laptop')!;
  assert.equal(laptops.rowsWithBase, 6514);
  assert.equal(laptops.bases, 5775);
  assert.equal(laptops.sharedBases.reduce((s,b) => s + b.count - 1, 0), 739);
  const sample = ['ACME', 'Acme', undefined, '__proto__'].map((maker,i) => ({
    ...rows[0]!, id: 'id-' + i, name: 'reused', maker, base: 'shared',
  }));
  const group = inventory(sample).find(g => g.rows)!;
  assert.deepEqual(group.makers.map(m => m.maker), [null, 'ACME', 'Acme', '__proto__']);
  assert.equal(group.bases, 1);
  assert.equal(group.missingMaker, 1);
});
