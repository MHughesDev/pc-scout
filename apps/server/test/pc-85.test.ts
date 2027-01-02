import assert from 'node:assert/strict';
import test from 'node:test';
import { syntheticPairs } from '../bench/identity/pairs.js';

test('the versioned suite preserves PC-47 and distinguishes product from offer labels', () => {
  const rows = syntheticPairs();
  assert.deepEqual(rows, syntheticPairs());
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length);
  assert.equal(new Set(rows.map(r => JSON.stringify([r.left, r.right]))).size, rows.length);
  const controls = rows.filter(r => r.stratum === 'pc47');
  assert.equal(controls.length, 25);
  assert.equal(controls.filter(r => r.product === 'same').length, 6);
  assert.equal(rows.length - controls.length, 144);
  assert.ok(rows.some(r => r.product === 'same' && r.offer === 'distinct'));
  assert.ok(rows.every(r => r.offer !== 'same' || r.product === 'same'));
});
