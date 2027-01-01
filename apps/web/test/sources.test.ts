import assert from 'node:assert/strict';
import test from 'node:test';
import { nextStep, sourceRows, type SourceRow } from '../src/lib/sources.js';

const row: SourceRow = {
  id: 'shop', name: 'Store', regions: ['US'], category: 'retailer', state: 'ready',
  activity: null, settings: ['SHOP_KEY'], missing: [], guide: 'PROVIDERS',
};

test('configured, measured and matching sources are distinct, including after access expires', () => {
  const activity = { attempts: 1, requests: 1, failures: 0, matches: 0, observed: 1, partial: 0, cacheHits: 1,
    cached: 1, empty: 0, lastAttemptMs: 10, lastNetworkMatchMs: null, lastOutcome: 'cached' as const,
    lastCached: true, lastPartial: false };
  const prior = { ...row, id: 'other', regions: ['*'], state: 'needs_credentials' as const,
    activity: { ...activity, matches: 1, cacheHits: 0, cached: 0, lastNetworkMatchMs: 10, lastOutcome: 'matched' as const, lastCached: false } };
  const rows = [row, { ...row, id: 'cached', activity }, prior];
  assert.deepEqual(sourceRows(rows, '', '', 'US', 'matches', 10), [prior]);
  assert.deepEqual(sourceRows(rows, 'SHOP_KEY store', '', 'GB', '', 10), [prior]);
  assert.equal(sourceRows(rows, '', 'ready', '', '', 10).length, 2);
  assert.deepEqual(sourceRows(rows, '', 'ready', 'US', 'matches', 10), []);
  assert.deepEqual(sourceRows(rows, '', 'ready', 'US', 'missing', 10), [rows[1]]);
  assert.deepEqual(sourceRows(rows, '', 'ready', 'US', 'unmeasured', 10), [row]);
  assert.match(nextStep(prior), /scope/);
  assert.match(nextStep({ ...prior, missing: ['SHOP_KEY'] }), /Missing settings/);
  assert.match(nextStep({ ...row, state: 'file_only' }), /authorized export/);
});
