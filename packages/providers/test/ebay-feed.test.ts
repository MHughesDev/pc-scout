import { test } from 'node:test';
import assert from 'node:assert/strict';
import { permission, type FeedApproval } from '../src/catalog/ebay-feed/permission.js';

const grant: FeedApproval = { product:'buy-feed-v1',marketplace:'EBAY_US',category:'123',
  scope:'private-comparison-and-history',redistribution:'none',cost:'free',
  from:'2026-12-01T00:00:00.000Z',until:'2027-01-01T00:00:00.000Z' };
const now = Date.parse('2026-12-05');

test('Feed approval is independent of Browse and limited to one dated US category', () => {
  permission(grant,now);
  for (const change of [{ product:'browse' },{ marketplace:'EBAY_CA' },{ category:'*' },{ scope:'lookup' },
    { redistribution:'allowed' },{ cost:'paid' },{ until:grant.from },{ from:grant.until }])
    assert.throws(() => permission({ ...grant, ...change },now));
  assert.throws(() => permission(grant,Date.parse(grant.until)));
});
