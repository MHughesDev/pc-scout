import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMany, passesQuery, type Listing } from '@pc-scout/core';
import { rehearse, checkIds } from '../scripts/release-scenarios/rehearsal.mjs';
import { ids, instant, scenarios } from '../scripts/release-scenarios/cases.mjs';

test('synthetic release probes exercise hardware, condition, lot and price constraints independently', t => {
  t.mock.method(Date, 'now', () => instant);
  for (const scenario of scenarios) {
    const rows: Listing[] = Object.entries(scenario.feeds).flatMap(([id, items]) => normalizeMany(items, {
      kind: scenario.filters.mode, provider: { id, name: id, tier: 'T1', region: 'US' },
    }));
    const eligible = rows.filter(row => passesQuery(row, scenario.filters));
    assert.deepEqual([...new Set(ids(eligible))], scenario.advanceAtPreview ? ['lab:closing'] : scenario.expected);
    if (scenario.name === 'ddr5') {
      assert.equal(eligible.length, 4); // duplicate lab page row and second provider
      assert.equal(eligible.find(r => r.externalId === 'cheap')!.totalPrice, undefined);
      assert.equal(eligible[0]!.totalPrice?.amount, 96);
    }
    if (scenario.name === 'gaming') {
      assert.equal(eligible[0]!.condition, 'refurb_manufacturer');
      const specs = eligible[0]!.specs;
      assert.ok(specs.kind === 'pc');
      assert.equal(specs.gpu?.integrated, false);
      assert.deepEqual(specs.storage?.map(d => d.media), ['nvme', 'hdd']);
    }
    if (scenario.name === 'auction') {
      assert.equal(eligible[0]!.lotSize, 3);
      assert.equal(eligible[0]!.auction?.currentBid?.amount, 42);
    }
  }
});

test('engine, SSE, reducer, reopened ledger and valuation reconcile without external requests', async () => {
  const original = { date: Date, fetch, mode: process.env.PC_SCOUT_MODE };
  for (const scenario of scenarios) {
    const report = await rehearse(scenario);
    assert.ok(report.finalMs >= report.firstMs);
    assert.equal(report.staleAfter15m + report.endedAfter15m, report.retained);
    assert.deepEqual(report.incompleteCosts, scenario.expected);
    assert.deepEqual({ date: Date, fetch, mode: process.env.PC_SCOUT_MODE }, original);
  }
  assert.throws(() => checkIds('visible', ['before'], ['after']), /visible.*missing.*after.*unexpected.*before/);
  assert.throws(() => checkIds('visible', ['dup', 'dup'], ['dup']), /visible/);
});

test('a failed browser step restores the process clock and transport', async () => {
  const original = { date: Date, fetch, mode: process.env.PC_SCOUT_MODE };
  await assert.rejects(rehearse(scenarios[0], async () => {
    await assert.rejects(fetch('https://unrecognized.invalid'), /unexpected transport/);
    throw new Error('stop check');
  }), /stop check/);
  assert.deepEqual({ date: Date, fetch, mode: process.env.PC_SCOUT_MODE }, original);
});
