import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDatabase } from '../src/inventory/database.js';
import { Ledger } from '../src/inventory/ledger.js';
import { localProofs } from '../src/valuation/proof.js';
import { at, proof, quote, receipt, run, sources } from './valuation-fixture.js';

const sale = { observationId: 1, amount: 85, currency: 'USD', verified: true as const,
  source: 'merchant.test', soldMs: at + 100, proof };
const line = { kind: 'procurement' as const, basis: 'awarded_unit' as const, observationId: 1,
  source: 'award.test', quantity: 2, unitAmount: 41, currency: 'USD', asOf: at };

test('local private proof, attestation and reconciled order charges are all necessary', t => {
  const ledger = new Ledger(':memory:', sources);
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-proof-'));
  t.after(() => { ledger.close(); rmSync(dir, { recursive: true, force: true }); });
  ledger.record(run('one'));
  ledger.record(run('two'));
  const store = ledger.valuations;
  const read = localProofs(dir);
  const now = at + 500;
  assert.throws(() => store.record({ sales: [sale] }, now));
  assert.throws(() => store.record({ sales: [sale] }, now, read));
  assert.throws(() => read('../private'));
  writeFileSync(join(dir, proof.sha256 + '.proof'), Buffer.from('Unrelated test document'));
  assert.throws(() => store.record({ sales: [sale] }, now, read));
  writeFileSync(join(dir, proof.sha256 + '.proof'), receipt());
  assert.throws(() => store.record({ sales: [{ ...sale, proof: undefined! }] }, now, read));
  for (const patch of [{ paidMinor: 9201 }, { paidMinor: 9199 }, { quantity: 0 }, { premium: -1 },
    { settledMs: at + 501 }, { settledMs: at }, { shipping: { min: 5, max: 6 } }, { kind: 'winning_bid' as never }]) {
    assert.throws(() => store.record({ sales: [{ ...sale, proof: { ...proof, ...patch } }] }, now, read));
  }
  const other = { ...sale, source: 'other.test', observationId: 2 };
  assert.throws(() => store.record({ references: [line], sales: [sale, other] }, now, read));
  assert.deepEqual(store.record({ references: [line], sales: [sale] }, now, read), { references: 1, sales: 1, quotes: 0, rates: 0 });
  assert.throws(() => store.record({ sales: [other] }, now, read));
  assert.throws(() => store.record({ sales: [{ ...sale, proof: { ...proof, settledMs: now } }] }, now, read));
  assert.throws(() => store.record({ references: [{ ...line, source: sale.source }] }, now));
  assert.throws(() => store.record({ references: [{ ...line, source: 'estimate', kind: 'estimate' }] }, now));
});

test('mixed lots, uncertain product identities and incompatible currencies cannot be sold as comparable units', t => {
  const ledger = new Ledger(':memory:', sources);
  t.after(() => ledger.close());
  ledger.record(run('pallet', { isLot: true, lotSize: 10 }));
  ledger.record(run('unidentified', { identifiers: undefined }));
  ledger.record(run('other-money', { price: { amount: 42, currency: 'CAD' } }));
  for (const observationId of [1, 2, 3]) {
    assert.throws(() => ledger.valuations.record({ sales: [{ ...sale, observationId }] }, at + 500, receipt));
  }
  assert.throws(() => ledger.valuations.record({ references: [line] }));
});

const query = { currency: 'USD', from: at - 1000, through: at + 1000, destination: 'US-MO', quantity: 1 };

test('settled orders use sold-time FX, preserve premium exactly once and isolate awarded lines and estimates', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  db.record(run('auction', { listingType: 'auction', buyerPremiumPercent: 10,
    auction: { currentBid: 30, bids: 2, buyItNow: 80, endsAt: new Date(at + 500).toISOString() } }));
  const two = { ...sale, proof: { ...proof, quantity: 2, premium: 17, paidMinor: 19400 } };
  const rates = { from: 'USD', to: 'CAD', rate: '1.25', asOf: at + 50, source: 'fx.test' };
  const references = [line, { ...line, kind: 'estimate' as const, basis: 'estimated_unit' as const, source: 'forecast', unitAmount: 50 }];
  db.valuations.record({ sales: [two], references, rates: [rates, { ...rates, asOf: at + 200, rate: '2' }],
    quotes: [quote(1, { kind: 'buy_now' })] }, at + 500, receipt);
  const single = db.compare(1, query)!;
  assert.equal(single.excluded['different order quantity'], 3);
  assert.deepEqual(single.groups.map(g => g.item.median), [null, 8000, 3000, null, null, null]);
  const early = db.compare(1, { ...query, through: at + 200, quantity: 2 })!;
  assert.equal(early.excluded['not yet settled'], 1);
  assert.equal(early.groups[3]?.item.count, 0);
  const beforeSale = db.compare(1, { ...query, through: at + 50 })!;
  assert.equal(beforeSale.cheapest, null);
  assert.equal(beforeSale.groups[1]?.missing['unknown-premium'], 1);
  const report = db.compare(1, { ...query, quantity: 2 })!;
  assert.deepEqual(report.groups.map(g => g.item.median), [null, 8000, 3000, 8500, 4100, 5000]);
  assert.deepEqual(report.groups.map(g => g.delivered.median), [null, null, null, 19400, null, null]);
  assert.equal(report.cheapest, null);
  assert.equal(JSON.stringify(report).includes(proof.sha256), false);
  const sold = report.points.find(p => p.kind === 'sale')!;
  assert.equal(sold.settlement?.settledMs, at + 400);
  assert.equal(sold.charges.premium, 17);
  assert.equal(sold.advertisedPremiumPercent, 10);
  assert.equal(db.compare(1, { ...query, quantity: 2, destination: 'US-NY' })!.groups[3]?.delivered.count, 0);
  const converted = db.compare(1, { ...query, quantity: 2, currency: 'CAD' })!;
  assert.equal(converted.groups[3]?.delivered.median, 24250);
  assert.deepEqual(converted.points.find(p => p.kind === 'sale')!.conversion.fx, rates);
});

test('legacy claims and inconsistent settlement records are withheld, explicit proof can upgrade a claim once', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-scout-legacy-'));
  const path = join(dir, 'db.sqlite');
  const ledger = new Ledger(path, sources);
  const raw = openDatabase(path);
  t.after(() => { ledger.close(); raw.close(); rmSync(dir, { recursive: true, force: true }); });
  ledger.record(run('old'));
  raw.prepare('INSERT INTO valuation_sales_v1 VALUES(1,1,?,?,?,?)').run(sale.soldMs, sale.amount, sale.currency, sale.source);
  const old = ledger.compare(1, query)!;
  assert.equal(old.excluded['missing settlement proof'], 1);
  assert.equal(old.groups[3]?.item.count, 0);
  assert.equal(old.points[0]?.ineligible, 'unconfirmed sale recorded');
  assert.equal(ledger.valuations.record({ sales: [sale] }, at + 500, receipt).sales, 1);
  assert.equal(ledger.valuations.record({ sales: [sale] }, at + 500, receipt).sales, 0);
  assert.equal(ledger.compare(1, query)!.groups[3]?.item.count, 1);
  raw.exec('UPDATE valuation_sales_v1 SET amount=80 WHERE observation_id=1');
  assert.equal(ledger.compare(1, query)!.excluded['invalid settlement'], 1);
  assert.equal(ledger.compare(1, query)!.groups[3]?.item.count, 0);
});

test('a paid amount never fills in missing native order charges', t => {
  const ledger = new Ledger(':memory:', sources);
  t.after(() => ledger.close());
  ledger.record(run('partial'));
  ledger.valuations.record({ sales: [{ ...sale, proof: { ...proof, shipping: null } }] }, at + 500, receipt);
  const report = ledger.compare(1, query)!;
  assert.equal(report.groups[3]?.item.count, 1);
  assert.equal(report.groups[3]?.delivered.count, 0);
  assert.equal(report.groups[3]?.missing['unknown-shipping'], 1);
});

test('anomalies are visible on their underlying price points and excluded from confidence cohorts', t => {
  const ledger = new Ledger(':memory:', sources);
  t.after(() => ledger.close());
  for (const price of [12, 13, 14, 15, 16, 17, 18, 500]) ledger.record(run('offer' + price, { price }));
  const report = ledger.compare(1, query)!;
  assert.deepEqual(report.points.find(p => p.original.amount === 500)?.outliers, ['item']);
  assert.equal(report.groups[0]?.item.count, 7);
  assert.equal(report.groups[0]?.item.excluded.outliers, 1);
});
