import test from 'node:test';
import assert from 'node:assert/strict';
import { duration, fieldRows, gaps, rate, sourceAdvice } from '../src/lib/data-health.js';

test('no invented percentages, ages, provider samples or uncovered edge periods', () => {
  assert.equal(rate(0, 0), '—');
  assert.equal(rate(0, 1), '0.0%');
  assert.equal(rate(1, 3), '33.3%');
  assert.equal(duration(null), '—');
  assert.equal(duration(3600000), '1.0h');
  assert.match(sourceAdvice(), /No instrumented/);
  assert.deepEqual(gaps(['2026-12-27', '2026-12-13', '2026-12-27'], 7), ['2026-12-20']);
  assert.deepEqual(gaps(['2026-12-30', '2027-01-02'], 1), ['2026-12-31 – 2027-01-01']);
  assert.deepEqual(gaps([], 1), []);
  assert.deepEqual(fieldRows({ category: 'memory', listings: 4, counts: { speed: 1, cas: 0 } }),
    [['cas', 0], ['speed', 1]]);
});
