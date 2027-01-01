import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeListing } from '@pc-scout/core';
import { Ledger } from '../src/inventory/ledger.js';
import { run, at, quote, sources } from './valuation-fixture.js';
import { sample } from './benchmark-fixture.js';

const q = { workload: 'Synthetic test', currency: 'USD', destination: 'US-MO', basis: 'item' as const, days: 7 };

test('rank compatible prices against a dated direct rate with original amounts and quote evidence', t => {
  const book = new Ledger(':memory:', sources);
  t.after(() => book.close());
  book.record(run('a', { price: 100 }));
  book.record(run('b', { price: { amount: 120, currency: 'CAD' } }));
  book.benchmarks.record([sample()]);
  const fx = { from: 'CAD', to: 'USD', rate: '0.75', asOf: at - 100, source: 'daily.test' };
  book.valuations.record({ rates: [{ ...fx, asOf: at + 1 }, { ...fx, asOf: at - 100 * 3600_000 }] });
  assert.equal(book.benchmarkReport(q, at + 5).excluded['stale-fx'], 1);
  book.valuations.record({ rates: [fx], quotes: [quote(1)] });
  const rows = book.benchmarkReport(q, at + 5).groups[0]!.items;
  assert.deepEqual(rows.map(s => s.price), [90, 100]);
  assert.equal(rows[0]!.perCost, 40 / 90);
  assert.equal(rows[0]!.fx?.asOf, fx.asOf);
  assert.equal(rows[0]!.native.amount, 120);
  assert.equal(rows[0]!.observationId, 2);
  assert.equal(rows[0]!.observedMs, at);
  assert.equal(rows[0]!.sample.source, sample().source);
  const delivered = book.benchmarkReport({ ...q, basis: 'delivered' }, at + 5);
  assert.equal(delivered.groups[0]!.items[0]!.price, 107);
  assert.equal(delivered.groups[0]!.items[0]!.quote?.source, 'quote.1');
  assert.equal(delivered.excluded['Missing exact delivered quote'], 1);
  assert.equal(book.benchmarkReport(q, at + 8 * 86400000).groups.length, 0);
});

test('separate versions, profiles, estimates, markets, conditions and inverse metrics', t => {
  const book = new Ledger(':memory:', sources);
  t.after(() => book.close());
  book.record(run('a', { price: 100 }));
  book.record(run('b', { condition: 'used' }));
  book.record(run('c', {}, at, 'CA'));
  book.benchmarks.record([
    sample(), sample({ sampleId: 'v2', version: '2' }),
    sample({ sampleId: 'profile', profile: 'Mobile' }),
    sample({ sampleId: 'estimate', evidence: 'estimated', samples: 0 }),
    sample({ sampleId: 'duration', unit: 'seconds', score: 5, direction: 'lower' }),
  ]);
  const groups = book.benchmarkReport(q, at + 10).groups;
  assert.equal(groups.length, 15);
  const metric = groups.flatMap(g => g.items).find(x => x.sample.direction === 'lower' && x.offerId === 1);
  assert.equal(metric?.perCost, 0.2 / 100);
  assert.throws(() => book.benchmarkReport({ ...q, currency: 'ZZZ' }, at + 1));
});

test('refuse an ended listing, lot, bid, withdrawn price, superseded price or changed catalog assignment', t => {
  const book = new Ledger(':memory:', sources);
  t.after(() => book.close());
  book.record(run('a'));
  book.benchmarks.record([sample()]);
  book.record(run('next', { externalId: 'a', availability: 'removed' }, at + 10));
  book.record(run('bid', { listingType: 'auction', auction: { currentBid: 100, bids: 3 } }));
  book.record(run('removed', { quantity: 0 }));
  book.record(run('ended', { endsAt: new Date(at + 5).toISOString() }));
  book.record(run('lot', { lotSize: 5, isLot: true }));
  book.record(run('reassign', { title: '32GB DDR5 (4x8GB) UDIMM Rev 1.0' }));
  const ambiguous = book.catalog.review().find(row => row.offerId === 6);
  assert.ok(ambiguous);
  book.catalog.correct(ambiguous.offerId, ambiguous.decisionId, 1);
  const report = book.benchmarkReport(q, at + 20);
  assert.equal(report.excluded['Unconfirmed variant'], 1);
  assert.equal(report.groups.length, 0);
});

test('a whole computer requires a separate measured system with complete hardware evidence', t => {
  const book = new Ledger(':memory:', sources);
  t.after(() => book.close());
  const single = run('desktop');
  single.kind = 'pc';
  const pc = normalizeListing({
    title: 'Desktop Ryzen 5 5600X RTX 3080 32GB DDR4 1TB SSD', externalId: 'desktop',
    price: 850, condition: 'new', identifiers: { upc: '036000291452' },
    url: 'https://shop.merchant.org/desktop', systemType: 'desktop',
  }, { provider: { id: 'shop', name: 'Shop', tier: 'T4', region: 'US' }, kind: 'pc' })!;
  pc.fetchedAt = new Date(at).toISOString();
  single.batches.set('shop', [pc]);
  book.record(single);
  assert.throws(() => book.benchmarks.record([sample()]));
  book.benchmarks.record([sample({ kind: 'pc', configuration: pc.title })]);
  assert.equal(book.benchmarkReport(q, at + 5).groups[0]!.items[0]!.price, 850);
});

test('too many combinations withhold the entire ranking', t => {
  const book = new Ledger(':memory:', sources);
  t.after(() => book.close());
  book.record(run('a'));
  book.benchmarks.record(Array.from({ length: 501 }, (_, i) => sample({ sampleId: 'row-' + i })));
  const result = book.benchmarkReport(q, at + 5);
  assert.equal(result.overflow, true);
  assert.deepEqual(result.groups, []);
});
