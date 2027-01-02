import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mixedRun, rehearse } from '../bench/mixed.mjs';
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

test('mixed rehearsal enforces limits before seeding and rejects unsafe overrides', async () => {
  for (const [key, value, reason] of [['fileBytes', 1000, 'file'], ['rssBytes', 1, 'rss'],
    ['reserveBytes', Number.MAX_SAFE_INTEGER, 'reserve']] as const) {
    const { stages } = await rehearse(100_000, { [key]: value });
    assert.equal(stages.length, 1);
    assert.equal(stages[0].status, 'stopped');
    assert.equal(stages[0].accepted, 0);
    assert.equal(stages[0].reason, reason);
  }
  await assert.rejects(rehearse(10_000, { reserveBytes: 1 }));
  await assert.rejects(rehearse(10_000_000));
});

test('a partial second stage cannot displace the reopened, replayed first stage', async () => {
  const { stages, lastVerified } = await rehearse(100_000, { fileBytes: 96 * 1024 ** 2 });
  assert.equal(lastVerified, 10_000);
  assert.equal(stages[0].status, 'verified');
  assert.equal(stages[0].listings, 1000);
  assert.equal(stages[0].products, 100);
  assert.equal(stages[0].addedByReplay, 0);
  for (const key of ['timelineMs','pageMs','titleMissMs']) assert.ok(stages[0][key].samples > 0);
  assert.equal(stages[1].status, 'stopped');
  assert.equal(stages[1].reason, 'file');
  assert.ok(stages[1].accepted < 100_000);
  assert.equal(stages[1].observations, undefined);
});
