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

import { replay } from '../bench/identity/replay.js';

test('the ledger, exact groups and advisory edges assess the same sources in both orders', () => {
  const rows = syntheticPairs();
  const mirror = replay(rows.find(r => r.offer === 'same')!);
  assert.equal(mirror.orderDisagreement, false);
  assert.equal(mirror.reversed.catalog, 'linked');
  assert.equal(mirror.forward.grouped, true);
  const separate = replay(rows.find(r => r.rule === 'condition only')!);
  assert.equal(separate.forward.catalog, 'linked');
  assert.equal(separate.reversed.grouped, false);
  assert.equal(replay(rows.find(r => r.rule === 'same seller SKU only')!).forward.catalog, 'review');
  assert.throws(() => replay({ ...rows[0]!, left: { ...rows[0]!.left, url: 'https://example.org/' } }));
});
