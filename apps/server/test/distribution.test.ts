import assert from 'node:assert/strict';
import test from 'node:test';
import { distribution, type Sample } from '../src/valuation/distribution.js';

function points(prices: number[], observedAt = 9): Sample[] {
  return prices.map((amountMinor, i) => ({
    id: `${observedAt}-${i}`, offerId: `offer-${i}`, amountMinor, observedAt,
  }));
}

test('empty or corrupted evidence never produces a zero market value', () => {
  const row = points([50])[0]!;
  const bad = [
    ...points([0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]),
    { ...row, observedAt: -1 }, { ...row, observedAt: NaN },
    { ...row, id: ' ' }, { ...row, offerId: '' },
  ];
  const stats = distribution(bad, 0, 9);
  assert.equal(stats.excluded.invalid, bad.length);
  assert.equal(stats.count, 0);
  assert.equal(stats.median, null);
  assert.equal(stats.iqr, null);
  assert.equal(stats.confidence, 'none');
  assert.equal(stats.depreciation.changePercent, null);
  assert.throws(() => distribution([], 10, 9), RangeError);
  assert.throws(() => distribution([], 1, NaN), RangeError);
});

test('percentiles interpolate prices in minor units and round half up without overflow', () => {
  const { min, p10, p25, median, p75, p90, max, iqr } = distribution(points([300, 100, 400, 200]), 0, 9);
  assert.deepEqual([min, p10, p25, median, p75, p90, max, iqr], [100, 130, 175, 250, 325, 370, 400, 150]);
  const limit = Number.MAX_SAFE_INTEGER;
  assert.equal(distribution(points([limit, limit - 1]), 0, 9).median, limit);
  assert.equal(distribution(points([limit, limit - 2]), 0, 9).median, limit - 1);
});

test('latest price wins once per offer, ties and conflicting replays are order independent', () => {
  const first = points([100], 1)[0]!;
  const second = points([90], 8)[0]!;
  const last = { ...second, id: 'z', amountMinor: 80 };
  const conflict = { ...first, id: 'inconsistent', offerId: 'other' };
  const rows = [last, ...Array(2000).fill(first), second, conflict, conflict,
    { ...conflict, amountMinor: 1 }, ...points([5], 0), ...points([10], 9)];
  const stats = distribution(rows, 1, 8);
  assert.deepEqual(stats, distribution([...rows].reverse(), 1, 8));
  assert.deepEqual(stats.excluded, { duplicates: 2001, invalid: 3, outside: 2, outliers: 0 });
  assert.equal(stats.count, 1);
  assert.equal(stats.median, 80);
  assert.equal(stats.confidence, 'low');
  assert.equal(stats.depreciation.changeMinor, null);
});

test('fences use distinct offers and report both tails without discarding source rows', () => {
  const rows = points([1, 97, 98, 99, 100, 101, 102, 103, 500, 500]);
  const stats = distribution(rows, 0, 9);
  assert.equal(stats.count, 7);
  assert.equal(stats.median, 100);
  assert.equal(stats.excluded.outliers, 3);
  assert.deepEqual(stats.outlierIds, ['9-0', '9-8', '9-9']);
  assert.equal(stats.confidence, 'low');
  assert.equal(rows.length, 10);
  assert.deepEqual(distribution(points([40, 100, 100, 100, 120, 140, 140, 140, 200]), 0, 9).outlierIds, []);
});

test('a sparse sample or zero IQR cannot support outlier rejection', () => {
  const sparse = points([90, 100, 110, 120, 130, 140, 9000]);
  const repeated = points([100, 100, 100, 100, 100, 100, 100, 9000]);
  assert.equal(distribution([...sparse, ...sparse], 0, 9).count, 7);
  assert.equal(distribution(repeated, 0, 9).count, 8);
  assert.equal(distribution(repeated, 0, 9).iqr, 0);
});

test('depreciation uses one observation per offer in each half, with sufficient support', () => {
  const first = points([90, 100, 110], 4);
  const last = points([70, 80, 90], 5);
  const stats = distribution([...first, ...first, ...last, ...last], 0, 9);
  assert.deepEqual(stats.depreciation, {
    earlierCount: 3, earlierMedian: 100, laterCount: 3, laterMedian: 80,
    changeMinor: -20, changePercent: -20,
  });
  assert.equal(stats.count, 3);
  assert.equal(stats.excluded.duplicates, 9);
  assert.equal(distribution([...first, ...last.slice(1)], 0, 9).depreciation.changeMinor, null);
  assert.equal(distribution([...points([1, 3, 5], 4), ...last], 0, 9).depreciation.changePercent, 2566.67);
});

test('confidence reflects distinct support, wide prices and older evidence', () => {
  const narrow = Array.from({ length: 20 }, (_, i) => 100 + i);
  assert.equal(distribution(points(narrow), 0, 9).confidence, 'high');
  assert.equal(distribution(points(narrow, 4), 0, 9).confidence, 'moderate');
  assert.equal(distribution(points(narrow.slice(0, 5)), 0, 9).confidence, 'moderate');
  assert.equal(distribution(points([10, 20, 30, 40, 50]), 0, 9).confidence, 'low');
  assert.equal(distribution(points([...narrow, 0]), 0, 9).confidence, 'moderate');
});
