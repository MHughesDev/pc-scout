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

test('PC-90 freezes the earlier sample before judging unseen sellers, prices and links', () => {
  const eligible = (i: number, t: number, value: number) => ({ ...sample(i, t, value), eligibleForBacktest: true });
  const train = Array.from({ length: 10 }, (_, i) => eligible(i, 1, 100 + i));
  const targets = [eligible(11, 7, 100), eligible(12, 8, 105), eligible(13, 9, 110)];
  const rows = [...train, ...targets, eligible(0, 7, 1), { ...eligible(15, 7, 11), link: 'url-1' },
    { ...eligible(16, 1, 12), knownAt: 5 }, { ...eligible(17, 1, 9), knownAt: 12 },
    { ...eligible(19, 2, 1), eligibleForBacktest: false }];
  const result = distribution(rows, 0, 9).forecast;
  assert.deepEqual(result, { cutoff: 5, training: 10, targets: 3, withheld: 5, estimateMinor: 105,
    meanAbsoluteErrorMinor: 3, interval: { low: 101, high: 108, inside: 1 } });
  assert.deepEqual(result, distribution(rows.reverse(), 0, 9).forecast);
  assert.equal(distribution(train, 0, 9).forecast.estimateMinor, null);
  assert.equal(distribution([...train.map(r => ({ ...r, amountMinor: 100 })), ...targets], 0, 9).forecast.interval, null);
  const tail = distribution([...train, eligible(77, 1, 9999)], 0, 9);
  assert.equal(tail.excluded.outliers, 1);
  assert.equal(tail.medianIncludingOutliers, 105);
});

test('PC-90 withholds paired movement when either side lacks seller, item link or native currency', () => {
  const rows = [1, 2, 3].flatMap(i => [sample(i, 1, 100), sample(i, 7, 50)]);
  assert.equal(distribution(rows, 0, 9).composition.pairedChangePercent, -50);
  for (const field of ['seller', 'link', 'nativeCurrency'] as const) {
    for (const when of [1, 7, 'both']) {
      for (const missing of [undefined, '', ' ']) {
        const incomplete = rows.map(r => when === 'both' || r.observedAt === when ? { ...r, [field]: missing } : r);
        const result = distribution(incomplete, 0, 9);
        assert.equal(result.composition.paired, 0);
        assert.equal(result.composition.pairedChangePercent, null);
        assert.equal(result.depreciation.changePercent, -50);
      }
    }
    const changed = rows.map(r => r.observedAt === 1 ? { ...r, [field]: 'other' } : r);
    assert.equal(distribution(changed, 0, 9).composition.paired, 0);
  }
});
