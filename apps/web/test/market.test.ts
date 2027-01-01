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

import { releaseLabel } from '../src/lib/market.js';
test('market update status keeps the last successful check distinct from a later failure', () => {
  assert.equal(releaseLabel({ state: 'off' }), '');
  const failed = releaseLabel({ state: 'failed', attempted: 2000, succeeded: 1000,
    installed: 1, remaining: 2, failures: 1, next: 5000 });
  assert.match(failed, /check failed/);
  assert.match(failed, /2 weeks pending/);
  assert.match(failed, /Last successful check/);
  assert.match(failed, /Next check/);
});

test('a cached installation reports its scope and the publisher cooldown', () => {
  const label = releaseLabel({ state: 'updated', attempted: 2000, succeeded: null,
    installed: 1, remaining: 0, failures: 0, next: 6000, cached: true, retryAfter: 6000 });
  assert.match(label, /Installed 1 release/);
  assert.match(label, /Cache detected, verification unchanged/);
  assert.match(label, /Publisher pause/);
  assert.doesNotMatch(label, /Last successful check/);
});
