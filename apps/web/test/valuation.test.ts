import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonUrl, formattedMinor, totalLabel } from '../src/lib/valuation.js';

test('comparison links preserve the clock, destination, pack quantity and target currency', () => {
  const path = comparisonUrl(7, 'JPY', 'US-MO', 3, 7, 864000000);
  assert.equal(path, '/api/inventory/7/valuation?currency=JPY&destination=US-MO&quantity=3&from=259200001&through=864000000');
});

test('missing totals and bounded estimates are distinct from exact prices', () => {
  const cost = { status: 'incomplete' as const, totalMinor: null, minMinor: 995, maxMinor: null, reasons: [], fx: null };
  assert.equal(totalLabel(cost, 2), 'Incomplete · ≥ 9.95');
  assert.equal(totalLabel({ ...cost, maxMinor: 1000 }, 2), 'Estimate · 9.95–10.00');
  assert.equal(totalLabel({ ...cost, minMinor: null }, 2), 'Incomplete');
  assert.equal(totalLabel({ ...cost, status: 'invalid' }, 2), 'Invalid');
  assert.equal(totalLabel({ ...cost, status: 'complete', totalMinor: 995 }, 3), '0.995');
  assert.equal(formattedMinor(1000, 0), '1,000');
  assert.equal(formattedMinor(Number.MAX_SAFE_INTEGER, 2), '90,071,992,547,409.91');
  assert.equal(formattedMinor(null, 2), '—');
});
