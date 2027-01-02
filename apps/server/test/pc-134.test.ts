import assert from 'node:assert/strict';
import test from 'node:test';
import { selectRevision, validateRevision, type Revision } from '../src/valuation/quote-revisions.js';
import { at } from './valuation-fixture.js';

const first: Revision = {
  observationId: 1, offerId: 1, kind: 'ask', currency: 'USD', quantity: 2, destination: 'US-MO', source: 'q1',
  replaces: null, recordedMs: at, effectiveMs: at, expiresMs: at + 60000, terms: 'confirmed',
  freight: { totalMinor: { min: 600, max: 600 } }, feesMinor: 50, dutyMinor: 0,
  premium: { fixedMinor: 100, tiers: [{ fromMinor: 0, bps: 500 }, { fromMinor: 10000, bps: 300 }] },
  tax: { base: ['item', 'premium', 'shipping'], bps: 500 },
};
const second: Revision = { ...first, source: 'q2', replaces: 'q1', recordedMs: at + 30, expiresMs: at + 50 };
test('PC-134 refuses malformed or double-counted terms and replays only known, effective revisions', () => {
  validateRevision(first, at);
  for (const patch of [{ quantity: 0 }, { feesMinor: -1 }, { expiresMs: at }, { destination: 'US Missouri' },
    { tax: { base: ['item', 'item'], bps: 10 } }, { premium: { fixedMinor: 1, tiers: [{ fromMinor: 10, bps: 100 }] } },
    { address: 'private' }, { freight: { totalMinor: { min: 3, max: 2 } } }]) {
    assert.throws(() => validateRevision({ ...first, ...patch } as Revision, at));
  }
  assert.equal(selectRevision([first, second], at - 1), null);
  assert.equal(selectRevision([first, second], at + 29)?.row.source, 'q1');
  assert.equal(selectRevision([first, second], at + 30)?.row.source, 'q2');
  assert.equal(selectRevision([first, second], at + 50)?.status, 'expired');
});

import { revisionCosts } from '../src/valuation/quote-revisions.js';
import { deliveredCost } from '../src/valuation/cost.js';

test('PC-134 disjoint combined freight, tiered premium, cap, minimum and taxable bases are counted once', () => {
  const calc = (patch: Partial<Revision> = {}, amount = 50) => {
    const costs = revisionCosts({ ...first, ...patch }, amount, at);
    return deliveredCost(amount, 'USD', costs, 'USD', at, null, 0);
  };
  // 10,000 item + 600 freight + 400 premium + 50 fee + 550 tax.
  assert.equal(calc().totalMinor, 11600);
  assert.equal(calc({}, 49).totalMinor, 11590);
  assert.equal(calc({ freight: { totalMinor: { min: 600, max: 600 }, freeFromMinor: 10000 } }).totalMinor, 10970);
  const ranged = calc({ freight: { totalMinor: { min: 600, max: 900 } } });
  assert.deepEqual([ranged.minMinor, ranged.maxMinor, ranged.totalMinor], [11600, 11915, null]);
  assert.equal(calc({ premium: { ...first.premium!, capMinor: 200 } }).totalMinor, 11390);
  assert.equal(calc({ premium: { ...first.premium!, minMinor: 500 } }).totalMinor, 11705);
  assert.equal(calc({ tax: null }).maxMinor, null);
  assert.equal(calc({ freight: null }).maxMinor, null);
  for (const terms of ['estimate', 'pickup', 'excluded'] as const) assert.equal(calc({ terms }).totalMinor, null);
  assert.throws(() => calc({ feesMinor: Number.MAX_SAFE_INTEGER }));
});
