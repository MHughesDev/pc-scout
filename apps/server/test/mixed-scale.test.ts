import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mixedRun, rehearse, forecast, recoveryTrial } from '../bench/mixed.mjs';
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

test('scale plans reserve four copies and WAL and refuse incomplete measurements', () => {
  const prior = { status: 'verified', target: 100_000, closedBytes: 155_000_000,
    totalMs: 50_000, peakWalBytes: 60_000_000 };
  const plan = forecast(1_000_000, prior);
  assert.equal(plan.copyBytes, 1_860_000_000);
  assert.equal(plan.walBytes, 120_000_000);
  assert.ok(plan.scratchBytes > 4 * plan.copyBytes + plan.walBytes);
  assert.equal(plan.projectedMs, 625_000);
  assert.throws(() => forecast(1_000_000, { ...prior, status: 'stopped' }));
  assert.throws(() => forecast(100_000_000, prior));
  assert.throws(() => forecast(10_000_000, { ...prior, target: 1_000_000, totalMs: NaN }));
});

test('an ambient witness prevents synthetic runs before opening any ledger', async () => {
  const key = 'PC_SCOUT_ARCHIVE_WITNESS';
  const previous = process.env[key];
  process.env[key] = 'never-open-this-witness';
  try { await assert.rejects(rehearse(), /without a witness/); }
  finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
});

test('larger recovery trials require explicit host eligibility, ceilings and a completed prior stage', async () => {
  const budget = { stageSeconds: 900, scratchMiB: 100 };
  for (const population of [1_000_000, 10_000_000, 100_000_000]) {
    await assert.rejects(recoveryTrial(population, budget), /private host/);
    const report = await recoveryTrial(population, { ...budget, privateHost: true });
    assert.equal(report.lastVerified, 0);
    assert.equal(report.stages.length, 1);
    assert.equal(report.stages[0].reason, 'projected-file');
    assert.equal(report.stages[0].accepted, 0);
  }
  await assert.rejects(recoveryTrial(10_000, { stageSeconds: Infinity, scratchMiB: 10 }));
  await assert.rejects(recoveryTrial(10_000, { stageSeconds: 30, scratchMiB: 0 }));
  const report = await recoveryTrial(10_000, { stageSeconds: 1, scratchMiB: 512 });
  assert.equal(report.stages[0].reason, 'projected-time');
});

test('a small synthetic recovery verifies both copies, replay and the independent recount', async () => {
  const report = await recoveryTrial(10_000, { stageSeconds: 300, scratchMiB: 512 });
  assert.equal(report.lastRecovered, 10_000);
  assert.equal(report.lastVerified, 10_000);
  const { recovery, peakBytes } = report.stages[0];
  assert.equal(recovery.restoredReplayAdditions, 0);
  assert.deepEqual(recovery.restoredCounts, {
    runs: 40, observations: 10_000, products: 100, listings: 1_000, linked: 1_000,
  });
  assert.ok(recovery.backupBytes > 0 && recovery.restoredBytes > 0);
  assert.ok(peakBytes > recovery.backupBytes + recovery.restoredBytes);
});
