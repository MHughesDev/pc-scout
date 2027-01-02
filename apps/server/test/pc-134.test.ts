import assert from 'node:assert/strict';
import test from 'node:test';
import { selectRevision, validateRevision, type Revision } from '../src/valuation/quote-revisions.js';
import { at, proof, receipt } from './valuation-fixture.js';
import { checkedSettlement, reconciles } from '../src/valuation/proof.js';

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

import { Ledger } from '../src/inventory/ledger.js';
import { quote, run, sources } from './valuation-fixture.js';

test('PC-134 reproduces rank changes, excludes expired and estimated evidence and rolls back conflicts', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  db.record(run('one', { price: 50, quantity: 4 }));
  db.record(run('two', { price: 56, quantity: 4 }));
  const legacy = quote(2, { quantity: 2 });
  const read = (delta: number) => db.compare(1, { from: at - 1, through: at + delta,
    currency: 'USD', destination: 'US-MO', quantity: 2 })!;
  db.valuations.record({ quotes: [legacy] }, at + 100);
  const update = { ...second, feesMinor: 1500 };
  assert.throws(() => db.valuations.record({ revisions: [first, { ...second, offerId: 2 }] }, at + 100));
  assert.equal(read(10).cheapest?.offerId, 2);
  assert.equal(db.valuations.record({ revisions: [first, update] }, at + 100).revisions, 2);
  assert.equal(db.valuations.record({ revisions: [first, update] }, at + 100).revisions, 0);
  assert.equal(read(10).cheapest?.offerId, 1);
  assert.equal(read(31).cheapest?.offerId, 2);
  assert.equal(read(51).points.find(p => p.offerId === 1)?.conversion.reasons[0], 'quote-expired');
  const estimate = { ...first, offerId: 2, observationId: 2, replaces: legacy.source, source: 'q3',
    terms: 'estimate' as const, recordedMs: at + 60 };
  db.valuations.record({ revisions: [estimate] }, at + 100);
  assert.equal(db.valuations.record({ quotes: [legacy] }, at + 100).quotes, 0);
  assert.equal(read(51).cheapest?.offerId, 2);
  assert.equal(read(61).cheapest, null);
  assert.throws(() => db.valuations.record({ revisions: [{ ...estimate, terms: 'confirmed' }] }, at + 100));
});

test('PC-134 rejects quote revision fields in payments and legacy quotes before any evidence can be persisted', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  db.record(run('first', { price: 50 }));
  db.record(run('second', { price: 55 }));
  const sale = { amount: 85, soldMs: at + 1, observationId: 1, currency: 'USD', verified: true as const,
    source: 'proof.1', proof };
  const query = { from: at, through: at + 500, currency: 'USD', destination: 'US-MO', quantity: 1 };
  for (const revision of [null, { terms: 'estimate', taxMax: null }, { terms: 'confirmed', taxMax: 100 }]) {
    const bad = JSON.parse(JSON.stringify({ ...sale, proof: { ...proof, paidMinor: 99999, revision } }));
    assert.equal(reconciles(bad, bad.proof, query.through), false);
    assert.throws(() => checkedSettlement(bad, query.through, receipt), /unreconciled/);
    assert.throws(() => db.valuations.record({ sales: [bad] }, query.through, receipt), /unreconciled/);
    const legacy = JSON.parse(JSON.stringify({ ...quote(1), revision }));
    assert.throws(() => db.valuations.record({ quotes: [quote(2), legacy] }, query.through), /Invalid valuation/);
    const report = db.compare(1, query)!;
    assert.equal(report.cheapest, null);
    assert.equal(report.points.some(p => p.kind === 'sale'), false);
  }
  assert.equal(db.valuations.record({ quotes: [quote(1)] }, query.through).quotes, 1);
  assert.equal(db.compare(1, query)?.cheapest?.conversion.totalMinor, 5700);
  assert.equal(db.valuations.record({ sales: [sale] }, query.through, receipt).sales, 1);
  assert.equal(db.compare(1, query)?.points.find(p => p.kind === 'sale')?.settlement?.paidMinor, 9200);
});
