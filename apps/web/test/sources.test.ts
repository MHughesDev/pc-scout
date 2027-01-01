import assert from 'node:assert/strict';
import test from 'node:test';
import { nextStep, sourceRows, type SourceRow } from '../src/lib/sources.js';

const row: SourceRow = {
  id: 'shop', name: 'Store', regions: ['US'], category: 'retailer', state: 'ready',
  activity: null, settings: ['SHOP_KEY'], missing: [], guide: 'PROVIDERS',
};

test('configured, measured and matching sources are distinct, including after access expires', () => {
  const activity = { attempts: 1, requests: 1, failures: 0, matches: 0, observed: 1, partial: 0, cacheHits: 1 };
  const prior = { ...row, id: 'other', regions: ['*'], state: 'needs_credentials' as const,
    activity: { ...activity, matches: 1, cacheHits: 0 } };
  const rows = [row, { ...row, id: 'cached', activity }, prior];
  assert.deepEqual(sourceRows(rows, '', 'matches', 'US'), [prior]);
  assert.deepEqual(sourceRows(rows, 'SHOP_KEY store', '', 'GB'), [prior]);
  assert.equal(sourceRows(rows, '', 'ready', '').length, 2);
  assert.match(nextStep(prior), /scope/);
  assert.match(nextStep({ ...prior, missing: ['SHOP_KEY'] }), /Missing settings/);
  assert.match(nextStep({ ...row, state: 'file_only' }), /authorized export/);
});
