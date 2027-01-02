import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publishedItems } from '../src/inventory/marketplace-files/profiles.js';

test('bundled retailer references remain separate from merchant exports', () => {
  const [amz, walmart, ...rest] = publishedItems();
  assert.deepEqual([amz.day, amz.assigned, amz.distinct], ['2027-01-01',118,117]);
  assert.deepEqual([walmart.assigned,walmart.distinct], [56,56]);
  assert.equal(rest.reduce((n,p) => n+p.assigned,0),0);
});
