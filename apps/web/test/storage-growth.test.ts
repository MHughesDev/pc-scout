import assert from 'node:assert/strict';
import test from 'node:test';
import { storageGrowth } from '../src/lib/storage-growth.js';

test('storage growth spans observed endpoints without filling internal or boundary gaps', () => {
  const series = { firstMs: Date.UTC(2026, 11, 29), days: [90, null, 120, null, 100, null] };
  const report = storageGrowth(series, 5);
  assert.equal(report.first?.date, '2026-12-31');
  assert.equal(report.last?.date, '2027-01-02');
  assert.equal(report.delta, -20);
  assert.equal(report.missing, 3);
  assert.equal(storageGrowth(series, 2).delta, null);
  assert.equal(storageGrowth(series, 1).first, undefined);
  assert.equal(storageGrowth({ firstMs: 0, days: [100, null, 100] }, 3).delta, 0);
});
