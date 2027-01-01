import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Ledger } from '../src/inventory/ledger.js';
import { openDatabase } from '../src/inventory/database.js';
import { deliveredCost } from '../src/valuation/cost.js';
import { at, proof, receipt, quote, run, sources } from './valuation-fixture.js';

const query = { currency: 'USD', from: at - 1000, through: at + 1000, destination: 'US-MO', quantity: 1 };

test('reopen and replay exact original charges, rate, winner and historical distribution', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-compare-'));
  const file = join(dir, 'inventory.sqlite');
  let current = new Ledger(file, sources);
  t.after(() => { current.close(); rmSync(dir, { recursive: true, force: true }); });
  const db = current;
  const usd = { from: 'CAD', to: 'USD', source: 'feed', asOf: at - 100, rate: '0.75' };
  db.record(run('unpriced-fees', { price: 10 }));
  db.record(run('domestic', { price: 105 }));
  db.record(run('converted', { price: { amount: 130, currency: 'CAD' } }));
  db.record(run('ranged', { price: 85 }));
  db.record(run('old', { price: 7, externalId: 'domestic' }, at - 500));
  db.valuations.record({ rates: [usd, { ...usd, asOf: at + 1, rate: '2.0' }], quotes: [
    quote(2), quote(3, { currency: 'CAD' }), quote(4, { shipping: { min: 1, max: 5 } }), quote(5),
  ] });
  const before = db.compare(1, query)!;
  db.close();
  const reopened = new Ledger(file, sources);
  current = reopened;
  const after = reopened.compare(1, query)!;
  assert.deepEqual(after, before);
  assert.equal(after.blocked, null);
  const win = after.cheapest!;
  assert.equal(win.observationId, 3);
  assert.deepEqual(win.original, { currency: 'CAD', amount: 130 });
  assert.deepEqual(win.conversion.fx, usd);
  assert.equal(win.conversion.totalMinor, 10275);
  assert.deepEqual(deliveredCost(win.original.amount, win.original.currency, win.charges,
    after.audit.currency, win.at, win.conversion.fx, after.audit.maxAgeMs), win.conversion);
  assert.equal(after.groups[0]!.item.count, 4);
  assert.equal(after.groups[0]!.item.excluded.duplicates, 1);
  assert.equal(after.groups[0]!.delivered.count, 2);
  assert.equal(after.groups[0]!.delivered.omitted, 2);
  assert.equal(after.groups[0]!.item.median, 9125);
  assert.equal(after.points.find(x => x.offerId === 4)!.conversion.maxMinor, 9200);
  assert.equal(reopened.compare(1, { ...query, destination: 'US-NY' })!.cheapest, null);
  assert.equal(reopened.compare(1, { ...query, quantity: 2 })!.cheapest, null);
  assert.equal(reopened.compare(1, { ...query, through: at + 3600_000 })!.cheapest, null);
  reopened.record(run('later', { externalId: 'converted', price: 299 }, at + 1001));
  assert.deepEqual(reopened.compare(1, query), before);
  assert.equal(reopened.compare(1, { ...query, through: at + 1100 })!.cheapest?.offerId, 2);
});

test('bids, buy-now, sales and asks remain separate even after deadlines and an explicit sale', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  db.record(run('auction', { listingType: 'auction', auction: {
    currentBid: 30, bids: 2, buyItNow: 80, endsAt: new Date(at + 500).toISOString() } }));
  db.record(run('opening', { listingType: 'auction', auction: { currentBid: 1, bids: 0 } }));
  db.record(run('fixed', { price: 89 }));
  db.valuations.record({ quotes: [quote(1, { kind: 'bid' }), quote(1, { kind: 'buy_now', premium: 0 }), quote(3)] });
  assert.equal(db.compare(1, { ...query, through: at + 100 })!.cheapest?.kind, 'buy_now');
  const afterDeadline = db.compare(1, query)!;
  assert.equal(afterDeadline.cheapest?.kind, 'ask');
  assert.deepEqual(afterDeadline.groups.map(g => g.item.median), [8900, 8000, 3000, null, null, null]);
  assert.equal(afterDeadline.excluded['no priced offer or bid'], 1);
  db.valuations.record({ sales: [{ observationId: 3, verified: true, soldMs: at + 300,
    amount: 85, currency: 'USD', source: 'merchant.receipt-1', proof }] }, at + 500, receipt);
  const after = db.compare(1, query)!;
  assert.equal(after.cheapest, null);
  assert.deepEqual(after.groups.map(g => g.item.median), [8900, 8000, 3000, 8500, null, null]);
  const late = db.compare(1, { ...query, from: at + 250 })!;
  assert.deepEqual(late.groups.map(g => g.item.median), [null, null, null, 8500, null, null]);
  assert.equal(late.points[0]?.saleSource, 'merchant.receipt-1');
});

test('condition, region, variant, catalog reassignment and damaged prices cannot contaminate a market', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-market-'));
  const path = join(dir, 'inventory.sqlite');
  const db = new Ledger(path, sources);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  db.record(run('this'));
  db.record(run('used', { condition: 'used', price: 2 }));
  db.record(run('other-region', { price: 3 }, at, 'CA'));
  db.record(run('variant', { title: 'DDR5 4x16GB UDIMM Rev 1.0', price: 5 }));
  db.record(run('bad', { price: 8 }));
  db.record(run('no-identity', { identifiers: undefined, price: 7 }));
  const decision = db.catalog.decisions(4)[0]!;
  db.catalog.correct(4, decision.decisionId, 1);
  const raw = openDatabase(path);
  try { raw.prepare('UPDATE observations SET amount=0 WHERE id=5').run(); } finally { raw.close(); }
  const result = db.compare(1, query)!;
  assert.equal(result.groups[0]?.item.median, 12500);
  assert.deepEqual(result.excluded, { 'different market': 1, 'different identity': 1, 'different condition': 1, 'corrupt observation': 1 });
  assert.equal(db.compare(6, query)!.blocked, 'No confirmed catalog match');
  assert.equal(db.compare(6, query)!.points.length, 1);
  assert.equal(db.compare(9900, query), null);
  assert.throws(() => db.compare(1, { ...query, from: at + 2000 }), RangeError);
  assert.throws(() => db.compare(1, { ...query, currency: 'ZZZ' }), RangeError);
});

test('missing rates never use a static fallback or a later observation to complete totals', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  db.record(run('foreign', { price: { amount: 10, currency: 'EUR' } }));
  db.valuations.record({ quotes: [quote(1, { currency: 'EUR' })], rates: [
    { source: 'historical', from: 'EUR', to: 'USD', rate: '1', asOf: at - 4 * 86400000 },
    { source: 'future', from: 'EUR', to: 'USD', rate: '2', asOf: at + 2 },
  ] });
  const report = db.compare(1, query)!;
  assert.equal(report.cheapest, null);
  assert.equal(report.groups[0]!.item.count, 0);
  assert.equal(report.groups[0]!.missing['stale-fx'], 1);
  assert.equal(report.points[0]!.conversion.fxAgeMs, 4 * 86400000);
});

test('an impossible delivery stays out of delivered statistics even with a complete entered quote', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  db.record(run('pickup', { localPickupOnly: true }));
  db.record(run('limited', { quantity: 1 }));
  db.record(run('no-deadline', { listingType: 'auction', auction: { buyItNow: 80 } }));
  db.valuations.record({ quotes: [quote(1), quote(2, { quantity: 2 }), quote(3, { kind: 'buy_now' })] });
  const single = db.compare(1, query)!;
  assert.equal(single.cheapest, null);
  assert.equal(single.groups[0]?.item.count, 2);
  assert.equal(single.groups[0]?.delivered.count, 0);
  assert.equal(single.groups[1]?.delivered.count, 0);
  const two = db.compare(1, { ...query, quantity: 2 })!;
  assert.equal(two.groups[0]?.delivered.count, 0);
  assert.equal(two.cheapest, null);
});

test('partial prices remain visible in history but cannot win a verified comparison', t => {
  const db = new Ledger(':memory:', sources, new Map([['@shop', 1]]));
  t.after(() => db.close());
  const low = run('partial', { price: 5 });
  low.providers[0]!.truncated = true;
  db.record(low);
  db.record(run('complete', { price: 100 }));
  db.valuations.record({ quotes: [quote(1), quote(2)] });
  const compared = db.compare(1, query)!;
  assert.equal(compared.cheapest?.offerId, 2);
  assert.equal(compared.points.find(p => p.offerId === 1)?.ineligible, 'unknown');
  assert.equal(db.compare(1, { ...query, through: at + 60_000 })?.cheapest, null);
});
