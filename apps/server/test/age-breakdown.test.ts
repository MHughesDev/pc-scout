import assert from 'node:assert/strict';
import test from 'node:test';
import { assessLifecycle, parseFreshnessMinutes } from '@pc-scout/core';
import { compliance, countVerification } from '../src/inventory/age-breakdown.js';

test('only configured targets enter compliance and unverified attempts stay in the denominator', () => {
  const policy = parseFreshnessMinutes('@store=1,US=2');
  const result = compliance();
  const read = { provider: 'store', startedMs: 1, observedMs: 10, finishedMs: 20, completed: true,
    requests: 1, cacheHits: 0, inconsistent: false };
  const sample = (patch = {}, region = 'US', asOf = 60_000) => {
    const input = { ...read, ...patch };
    const life = assessLifecycle({ availability: 'active', region }, input, asOf, policy);
    countVerification(result, input.provider, 'fixed', life, policy);
  };
  sample();
  sample({}, 'US', 60_001);
  sample({ provider: 'regional' }, 'US', 60_001);
  sample({ provider: 'regional' }, 'GB');
  sample({ provider: 'import-file' });
  sample({ finishedMs: 61_000 });
  sample({ completed: false });
  sample({ cacheHits: 1 });
  sample({ requests: null });
  assert.deepEqual(result, { eligible: 6, compliant: 2, overdue: 1, inconclusive: 3,
    excluded: { file: 1, inactive: 0, invalidTime: 1, noTarget: 1 }, targets: { 1: 5, 2: 1 } });
});
