import { at, run, sources } from './valuation-fixture.js';
import { Ledger } from '../src/inventory/ledger.js';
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

test('health separates publication, run completion, trusted changes and verification with later partial evidence', async t => {
  const ledger = new Ledger(':memory:', sources, parseFreshnessMinutes('*=1'));
  t.after(() => ledger.close());
  const sample = { postedAt: new Date(at - 1000).toISOString(), url: 'https://shop.merchant.org/am4', externalId: 'am4' };
  ledger.record(run('first', { ...sample, availability: 'unavailable' }, at));
  ledger.record(run('second', { ...sample, price: 90 }, at + 1000));
  ledger.record(run('third', { ...sample, price: 90 }, at + 2000));
  const partial = run('partial', { ...sample, price: 1 }, at + 3000);
  partial.providers[0]!.truncated = true;
  ledger.record(partial);
  const cached = run('reused', sample, at + 4000);
  cached.providers[0]!.quality!.cacheHits = 1;
  assert.equal(ledger.record(cached).observed, 0);
  const provider = (await ledger.measure(at + 5000)).providers[0]!;
  const { clocks } = provider.ageBreakdown!;
  assert.equal(provider.verification.inconclusive, 1);
  assert.equal(provider.verification.compliant, 0);
  assert.equal(clocks.observation.meanMs, 2000);
  assert.equal(clocks.publication.meanMs, 6000);
  assert.equal(clocks.collection.meanMs, 1998);
  assert.equal(clocks.verification.meanMs, 3000);
  assert.equal(clocks.stockSignal.meanMs, 3000);
  assert.equal(clocks.priceChange.meanMs, 4000);
  assert.equal(clocks.stockChange.meanMs, 4000);
  assert.equal((await ledger.measure(at + 63_000)).providers[0]!.verification.overdue, 1);
});
