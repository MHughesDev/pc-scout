import assert from 'node:assert/strict';
import test from 'node:test';
import { ageLabel, matchAge, nextStep, sourceRows, type SourceRow } from '../src/lib/sources.js';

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

test('match freshness is independent of a more recent failure and uses the report clock', () => {
  const day = 86_400_000;
  const activity = { attempts: 2, requests: 2, failures: 1, matches: 1, observed: 1, partial: 0, cacheHits: 0,
    cached: 0, empty: 0, lastAttemptMs: day, lastNetworkMatchMs: 10, lastOutcome: 'timeout' as const,
    lastCached: false, lastPartial: false };
  const rows = [{ ...row, activity }];
  assert.equal(matchAge(activity, day + 9), 'recent');
  assert.equal(matchAge(activity, day + 10), 'stale');
  assert.equal(ageLabel(10, day + 9), '23 h ago');
  assert.equal(ageLabel(10, day + 10), '1 d ago');
  assert.equal(ageLabel(day, day + 10), 'under 1 min ago');
  assert.deepEqual(sourceRows(rows, '', 'ready', '', 'stale', day + 10), rows);
  assert.deepEqual(sourceRows(rows, '', 'ready', '', 'recent', day + 10), []);
  assert.deepEqual(sourceRows(rows, '', 'ready', '', 'miss', day + 9), rows);
  assert.deepEqual(sourceRows(rows, '', 'ready', '', 'missing', day + 10), []);
});
