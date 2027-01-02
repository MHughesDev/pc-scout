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
