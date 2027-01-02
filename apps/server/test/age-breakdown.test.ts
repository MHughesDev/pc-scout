import { at, run, sources } from './valuation-fixture.js';
import { Ledger } from '../src/inventory/ledger.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { assessLifecycle, parseFreshnessMinutes } from '@pc-scout/core';
import { ageDistribution, ageSampleLimit, compliance, countVerification } from '../src/inventory/age-breakdown.js';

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

test('nearest rank, median and mean agree with independent empirical CDF on empty, odd and even samples', () => {
  for (const n of [0, 1, 2, 3, 19, 20, 21, 41, 100, 128]) {
    const values = Array.from({ length: n }, (_, i) => i * 253 % 81);
    const quantile = (p: number) => Math.min(...values.filter(v => values.filter(other => other <= v).length / n >= p));
    const median = n % 2 ? quantile(.5) : (quantile(.5) + quantile((n / 2 + 1) / n)) / 2;
    assert.deepEqual(ageDistribution([...values], n + 3), {
      measured: n, excluded: 3, meanMs: n ? values.reduce((a, b) => a + b) / n : null,
      medianMs: n ? median : null, p95Ms: n ? quantile(.95) : null,
    });
  }
});

test('listing limit bounds diagnostics but never caps compliance, and timelines stop at 32 observations', async t => {
  const ledger = new Ledger(':memory:', sources, parseFreshnessMinutes('@shop=1'));
  t.after(() => ledger.close());
  for (let i = 0; i <= ageSampleLimit; i++) ledger.record(run('id' + i, {}, at + i));
  for (let i = 0; i < 35; i++) ledger.record(run('more' + i, { externalId: 'same',
    url: 'https://shop.merchant.org/secret-item', price: i ? 10 : 5 }, at + 1000 + i));
  const report = await ledger.measure(at + 2000);
  const provider = report.providers[0]!;
  assert.equal(provider.verification.compliant, ageSampleLimit + 2);
  assert.equal(provider.ageBreakdown!.sampled, ageSampleLimit);
  assert.equal(provider.ageBreakdown!.omitted, 2);
  assert.equal(provider.ageBreakdown!.clocks.observation.measured, ageSampleLimit);
  assert.equal(provider.ageBreakdown!.stopped.history_limit, 1);
  assert.equal(provider.ageBreakdown!.clocks.priceChange.measured, 0);
  assert.doesNotMatch(JSON.stringify(report), /secret-item|merchant.org|036000291452/i);
});

test('file history, invalid clocks, legacy reads, closed listings and missing stock signals stay distinct', async t => {
  const ledger = new Ledger(':memory:', new Set(['shop', 'import-shop']), parseFreshnessMinutes('*=1'));
  t.after(() => ledger.close());
  const file = run('import:file', {}, at - 500);
  file.mode = 'import';
  const items = file.batches.get('shop')!;
  file.batches = new Map([['import-shop', items]]);
  items[0]!.provider.id = 'import-shop';
  file.providers[0]!.providerId = 'import-shop';
  delete file.providers[0]!.quality;
  ledger.record(file);
  const legacy = run('legacy', {}, at - 1000);
  delete legacy.providers[0]!.quality;
  ledger.record(legacy);
  ledger.record(run('future', {}, at + 100));
  ledger.record(run('removed', { availability: 'removed' }, at - 100));
  ledger.record(run('missing', { availability: undefined, postedAt: new Date(at + 100).toISOString() }, at - 300));
  const { providers } = await ledger.measure(at);
  const shop = providers.find(p => p.provider === 'shop')!;
  assert.deepEqual(shop.verification, { eligible: 2, compliant: 0, overdue: 0, inconclusive: 2,
    excluded: { file: 0, inactive: 1, invalidTime: 1, noTarget: 0 }, targets: { 1: 2 } });
  assert.equal(shop.ageBreakdown!.clocks.publication.measured, 0);
  assert.equal(shop.ageBreakdown!.clocks.observation.excluded, 1);
  assert.equal(shop.ageBreakdown!.clocks.verification.measured, 2);
  assert.equal(shop.ageBreakdown!.clocks.stockSignal.measured, 1);
  const imported = providers.find(p => p.provider === 'import-shop')!;
  assert.equal(imported.verification.excluded.file, 1);
  assert.equal(imported.ageBreakdown!.clocks.observation.meanMs, 500);
  assert.equal(imported.ageBreakdown!.clocks.collection.measured, 0);
  assert.equal(imported.ageBreakdown!.clocks.verification.measured, 0);
});
