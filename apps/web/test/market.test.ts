import test from 'node:test';
import assert from 'node:assert/strict';
import { initialFilters, marketUrl, segments, price, dateLabel } from '../src/lib/market.js';

test('market caps retain cents, query characters and missing values', () => {
  const url = marketUrl({ ...initialFilters, q: 'B&H #1', max: '299.99', week: 'all' }, 25);
  const fields = new URLSearchParams(url.split('?')[1]);
  assert.equal(fields.get('maxCents'), '29999');
  assert.equal(fields.get('q'), 'B&H #1');
  assert.equal(fields.get('offset'), '25');
  assert.equal(fields.get('week'), 'all');
  assert.equal(price(null), 'Unknown');
  assert.equal(dateLabel('2026-12-27'), 'Dec 27, 2026');
});
test('the chart leaves real gaps and preserves flat series', () => {
  assert.deepEqual(segments([null, null]), []);
  assert.deepEqual(segments([2, 3, null, 1]).map(line => line.length), [2, 1]);
  assert.deepEqual(segments([15, 15])[0]!.map(p => p.y), [14, 14]);
});
