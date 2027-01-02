import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diversity, registry, period } from '../bench/retained-growth.mjs';

const source = {
  source: 'source-1', publisher: 'publisher-1', operator: 'operator-1', endpoint: 'endpoint-1',
  provider: 'provider-1', purpose: 'stock', region: 'US', approved: true,
};
const alternate = { ...source, source: 'source-2', provider: 'provider-2' };

test('repetition requires separate dates on each eligible route and groups aliases by independent dimension', () => {
  const routes = registry([source, alternate]);
  const a = { source: source.source, qualifies: true };
  const b = { source: alternate.source, qualifies: true };
  const one = { date: '2026-01-01', measured: true, checks: [a, b] };
  assert.equal(diversity(routes, [one, one]).recurring.source, 0);
  const two = { ...one, date: '2026-01-02' };
  assert.deepEqual(diversity(routes, [one, two]).recurring,
    { source: 2, publisher: 1, operator: 1, endpoint: 1, provider: 2 });
  assert.equal(diversity(routes, [one, { ...two, measured: false }]).recurring.publisher, 0);
});

test('reject unauthorized, ambiguous, duplicate and free-text route evidence', () => {
  for (const row of [{ ...alternate, approved: false }, { ...alternate, operator: 'operator-2' },
    { ...source, source: 'source-2' }, { ...alternate, provider: 'personal-name' }, { ...alternate, query: 'secret' }]) {
    assert.throws(() => registry([source, row]));
  }
});

const startMs = Date.UTC(2025, 0, 1), day = 86_400_000;
const date = (n: number) => new Date(startMs + n * day).toISOString().slice(0, 10);
function summary(key: string) {
  const asOfMs = Date.parse(key);
  const metadata = { version: 'pc-scout.health.v1', asOfMs, storageMs: asOfMs - 5, mixedTime: true,
    scope: 'summary', provider: '', category: '', excluded: 'synthetic-private-control' };
  const metrics = ['products','listings','observations'].map(unit => ({
    metric: 'retained.' + unit, dimension: '', key: '', unit: 'count',
    value: unit === 'observations' ? (asOfMs - startMs) / day : 1,
  }));
  const digest = createHash('sha256').update(JSON.stringify(metadata));
  for (const row of metrics) digest.update(JSON.stringify(row) + '\n');
  const manifest = { ...metadata, count: metrics.length, omitted: 0, revision: digest.update('0').digest('hex') };
  return { manifest, metrics };
}

function rehearsal() {
  const boundaries = Array.from({ length: 31 }, (_, i) => ({
    frozenFromMs: startMs + day * i, frozenUntilMs: startMs + day * i + 1,
    reference_rows: 0, settled_sales: 0,
  }));
  const days = Array.from({ length: 30 }, (_, i) => ({
    date: date(i), gap: null as string | null, requests: 1, peakBytes: 1024, checks: [], flows: [],
  }));
  return { kind: 'private-operations-v1', hostAlias: 'host-1', approved: true, startMs,
    maxRequests: 30, maxBytes: 4096, target: { unit: 'observations', organic: 1 },
    sources: [source], boundaries, days };
}

test('require 31 independently pinned closing clocks or explicit adjacent gaps, with bounded private resources', () => {
  const plan = rehearsal();
  const result = period(plan, summary);
  assert.equal(result.days.length, 30);
  assert.equal(result.days[29].net.observations, 1);
  assert.equal(result.budget.knownRequests, 30);
  assert.throws(() => period({ ...plan, maxRequests: 29 }, summary));
  assert.throws(() => period({ ...plan, maxBytes: 1023 }, summary));
  assert.throws(() => period({ ...plan, kind: 'simulation' }, summary));
  assert.throws(() => period(plan, summary, startMs + 30 * day - 1));
  assert.throws(() => period(plan, () => summary(date(0))));
  assert.throws(() => period(plan, (key: string) => {
    const r = summary(key);
    r.metrics[0]!.value++;
    return r;
  }));
  const incomplete = { ...plan, boundaries: plan.boundaries.map((b, i) => i === 4 ? null : b) };
  assert.throws(() => period(incomplete, summary));
  for (const i of [3, 4]) incomplete.days[i]!.gap = 'snapshot';
  assert.equal(period(incomplete, summary).days.filter((d: { measured: boolean }) => d.measured).length, 28);
  plan.days[2]!.date = date(1);
  assert.throws(() => period(plan, summary));
});
