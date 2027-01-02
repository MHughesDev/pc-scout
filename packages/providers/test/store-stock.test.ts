import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareBranches } from '../src/transports/store-stock/index.js';

const observedAt = '2027-01-01T01:00:00Z';
const now = Date.parse(observedAt) + 60_000;
const row = { item: 'SKU-1', observedAt, selectedBranch: '01', branch: '01', quantity: 2,
  pickup: true, inStock: true, ship: true, distanceKm: 5, from: observedAt, to: '2027-01-01T03:00:00Z' };
const second = { ...row, branch: '02', selectedBranch: '02', distanceKm: undefined };
const edition = { version: 1, source: 'microcenter', host: 'www.microcenter.com', region: 'US',
  rights: 'licensed-branch-comparison', until: '2027-01-02T00:00:00Z', maxAgeMinutes: 10,
  observedAt, branches: ['01', '02'], rows: [row, second, row, { ...row, item: 'SKU-2', ship: false }] };

test('two branches retain three pickup options but just one shipped item, independently of radius', t => {
  const wire = t.mock.method(globalThis, 'fetch', async () => { throw Error('offline'); });
  const result = compareBranches(edition, 5, now);
  assert.deepEqual(result.counts, { input: 4, accepted: 3, duplicates: 1, rejected: 0, branchConflicts: 0,
    branches: 2, knownLocalStock: 3, pickupOptions: 3, pickupOnlyItems: 1, windows: 3,
    missingDistances: 1, radiusMatches: 2, shippedItems: 1, shippingConflicts: 0 });
  assert.equal(compareBranches(edition, 4, now).nearby.length, 0);
  assert.deepEqual(compareBranches(edition, 5, now), result);
  assert.equal(wire.mock.callCount(), 0);
});

test('stock, transfer eligibility and merchant shipping conflicts stay separate', () => {
  const transfer = { ...second, quantity: 0, inStock: false, ship: false };
  const result = compareBranches({ ...edition, rows: [row, transfer] }, 10, now);
  assert.equal(result.counts.shippingConflicts, 1);
  assert.equal(result.counts.shippedItems, 0);
  assert.equal(result.counts.pickupOnlyItems, 0);
  assert.equal(result.rows[1]?.local, false);
  assert.equal(result.rows[1]?.pickup, true);
  const bad = compareBranches({ ...edition, rows: [row, { ...row, quantity: 3 },
    { ...second, selectedBranch: '01' }, { ...second, observedAt: '2027-01-01T01:00:30Z' },
    { ...second, quantity: 0 }, { ...second, distanceKm: -1 }, { ...second, to: observedAt }] }, 0, now);
  assert.equal(bad.counts.accepted, 0);
  assert.equal(bad.counts.branchConflicts, 1);
  assert.equal(bad.counts.rejected, 7);
});

test('grants, clocks, route and radius are checked before comparison', () => {
  for (const patch of [{ rights: 'display' }, { source: 'other' }, { host: 'microcenter.com' },
    { until: observedAt }, { observedAt: '2027-01-01T01:05:00Z' }, { maxAgeMinutes: 1 },
    { maxAgeMinutes: 61 }, { branches: ['01', '01'] }, { region: 'CA' }]) {
    assert.throws(() => compareBranches({ ...edition, ...patch }, 1, now));
  }
  assert.throws(() => compareBranches(edition, NaN, now));
});
