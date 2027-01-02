import assert from 'node:assert/strict';
import test from 'node:test';
import { distribution, type Sample } from '../src/valuation/distribution.js';

function sample(i: number, observedAt: number, amountMinor: number): Sample {
  return { id: observedAt + '-' + i, offerId: String(i), seller: 'seller-' + i, link: 'url-' + i,
    observedAt, amountMinor, knownAt: observedAt, nativeCurrency: 'USD' };
}

test('PC-90 separates composition changes, repeated offers, mirrors and unknown sellers', () => {
  const observations = [sample(1, 1, 100), sample(2, 1, 90), sample(3, 1, 110), sample(4, 1, 500),
    sample(1, 8, 100), sample(2, 8, 90), sample(3, 8, 110), sample(5, 8, 5),
    { ...sample(6, 8, 6), seller: undefined, link: 'url-5' }];
  const stats = distribution(observations, 0, 9);
  assert.equal(stats.depreciation.changeMinor, -15);
  assert.deepEqual(stats.composition, { paired: 3, pairedChangeMinor: 0, pairedChangePercent: 0, sellers: 5,
    unknownSellers: 1, entered: 1, exited: 1, possibleMirrorOffers: 2 });
  assert.deepEqual(distribution(observations.reverse(), 0, 9), stats);
  assert.equal(JSON.stringify(stats).includes('seller-'), false);
  assert.equal(JSON.stringify(stats).includes('url-'), false);
});

import { Ledger } from '../src/inventory/ledger.js';
import { at, quote, run, sources } from './valuation-fixture.js';
test('PC-90 labels shared links and keeps currencies, basis, condition and price kinds independent', t => {
  const db = new Ledger(':memory:', sources);
  t.after(() => db.close());
  const url = 'https://shop.merchant.org/part/123';
  db.record(run('first', { url }));
  db.record(run('second', { url, price: 99 }));
  db.record(run('used', { condition: 'used', price: 10 }));
  db.record(run('foreign', { price: { amount: 10, currency: 'EUR' } }));
  db.valuations.record({ quotes: [quote(1)], rates: [{ source: 'stale', from: 'EUR', to: 'USD',
    asOf: at - 4 * 86400000, rate: '2' }] });
  const result = db.compare(1, { from: at - 1, through: at + 100, currency: 'USD', quantity: 1, destination: 'US-MO' })!;
  const group = result.groups[0]!;
  assert.deepEqual(group.comparison.nativeCurrencies, ['EUR', 'USD']);
  assert.equal(group.item.count, 2);
  assert.equal(group.delivered.count, 1);
  assert.equal(group.item.composition.possibleMirrorOffers, 2);
  assert.equal(result.points.filter(r => r.possibleMirror).length, 2);
  assert.equal(group.missing['stale-fx'], 1);
  assert.equal(result.excluded['different condition'], 1);
  assert.equal(result.groups.find(g => g.kind === 'sale')?.item.count, 0);
  assert.equal(JSON.stringify(result).includes(url), false);
});
