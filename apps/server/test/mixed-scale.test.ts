import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mixedRun } from '../bench/mixed.mjs';
import { Ledger } from '../src/inventory/ledger.js';

test('mixed corpus preserves ten distinct listings per keyed product on every visit', () => {
  const run = mixedRun(0);
  assert.deepEqual(run, mixedRun(0));
  const ledger = new Ledger(':memory:', new Set(run.batches.keys()));
  try {
    for (let i = 0; i < 10; i++) assert.equal(ledger.record(mixedRun(i)).observed, 250);
    assert.equal(ledger.summary().offers, 250);
    assert.equal(ledger.summary().observations, 2500);
    assert.deepEqual(ledger.catalog.products().map(p => p.offers), Array(25).fill(10));
    assert.deepEqual(ledger.history(1).items.map(i => i.data.price.amount), [109,108,107,106,105,104,103,102,101,100]);
    assert.equal(ledger.record(mixedRun(10)).observed, 250);
    assert.equal(ledger.summary().offers, 500);
  } finally { ledger.close(); }
});
