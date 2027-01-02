import { mkdtempSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diversity, registry, period, readPrivate, retainedGrowth } from '../bench/retained-growth.mjs';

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

function operatingExample() {
  const plan = rehearsal();
  const days = plan.days.map((entry, i) => {
    const unchanged = { source: source.source, category: 'memory', unit: 'products', before: 1, after: 1,
      incoming: 0, organic: 0, backfill: 0, revisions: 0, duplicates: 0, erasures: 0, losses: 0 };
    const check = { source: source.source, result: 'verified_active', requests: 1, usable: 1, finishedMs: startMs + i * day };
    return { ...entry, checks: [check], flows: [unchanged, { ...unchanged, unit: 'listings' },
      { ...unchanged, unit: 'observations', before: i, after: i + 1, incoming: 1, organic: 1 }] };
  });
  return { ...plan, days };
}

test('keep organic additions, revisions, duplicates, erasure and loss separate across thirty days', () => {
  const plan = operatingExample();
  const first = plan.days[0]!;
  Object.assign(first.flows[2]!, { organic: 0, backfill: 1 });
  Object.assign(first.checks[0]!, { result: 'cached', usable: 0 });
  Object.assign(plan.days[1]!.flows[1]!, { revisions: 1, duplicates: 4, incoming: 5 });
  Object.assign(plan.days[2]!.flows[2]!, { organic: 3, erasures: 1, losses: 1, incoming: 3 });
  const result = retainedGrowth(plan, summary);
  assert.equal(result.status, 'hold');
  assert.equal(result.measuredDays, 30);
  assert.equal(result.daysMeetingTarget, 29);
  assert.equal(result.diversity.eligibleDays[0].days, 29);
  assert.deepEqual(result.totals.observations, { organic: 31, backfill: 1, revisions: 0, duplicates: 0,
    erasures: 1, losses: 1, net: 30, requestsPerOrganic: 30 / 31, requestsPerAddition: 30 / 32 });
  assert.equal(result.totals.listings.net, 0);
  assert.equal(result.totals.listings.requestsPerAddition, null);
  assert.equal(result.totals.listings.duplicates, 4);
  assert.equal(result.totals.listings.revisions, 1);
  assert.doesNotMatch(JSON.stringify(result), /host-1|synthetic-private-control/);
});

test('mismatched snapshots, stale proof, substitution of sales, key drift and double-counted checks fail closed', () => {
  for (const change of [{ after: 2 }, { category: 'storage' }, { unit: 'settled_sales' }, { incoming: 5 }]) {
    const plan = operatingExample();
    Object.assign(plan.days[2]!.flows[2]!, change);
    assert.throws(() => retainedGrowth(plan, summary));
  }
  for (const change of [{ result: 'payment_verified' }, { finishedMs: startMs }, { requests: 2 },
    { usable: 2 }, { result: 'cached', usable: 0 }]) {
    const plan = operatingExample();
    Object.assign(plan.days[2]!.checks[0]!, change);
    assert.throws(() => retainedGrowth(plan, summary));
  }
  const plan = operatingExample();
  plan.days[1]!.checks.push(plan.days[1]!.checks[0]!);
  assert.throws(() => retainedGrowth(plan, summary));
});

test('read only owner-private bounded regular files, excluding substituted links', t => {
  const dir = mkdtempSync(join(tmpdir(), 'scout-growth-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (name: string, value: unknown) => writeFileSync(join(dir, name + '.json'), JSON.stringify(value), { mode: 0o600 });
  put('growth', operatingExample());
  for (let i = 0; i <= 30; i++) put(date(i), summary(date(i)));
  assert.equal(readPrivate(dir).daysMeetingTarget, 30);
  const input = join(dir, date(1) + '.json');
  rmSync(input);
  symlinkSync(join(dir, date(2) + '.json'), input);
  assert.throws(() => readPrivate(dir));
});

test('eligible published and paid evidence add distinct purposes without inflating stock coverage', () => {
  const plan = operatingExample();
  plan.sources.push({ ...alternate, purpose: 'reference' },
    { ...source, source: 'source-3', purpose: 'settlement' });
  for (const b of plan.boundaries) b.reference_rows = b.settled_sales = 1;
  plan.maxRequests *= 3;
  for (const row of plan.days) {
    row.requests = 3;
    for (const [id, result, unit] of [
      ['source-2', 'published', 'reference_rows'], ['source-3', 'payment_verified', 'settled_sales'],
    ] as const) {
      row.checks.push({ ...row.checks[0]!, source: id, result });
      row.flows.push({ ...row.flows[0]!, source: id, unit });
    }
  }
  const report = retainedGrowth(plan, summary);
  assert.equal(report.diversity.recurring.publisher, 1);
  assert.equal(report.diversity.recurringByMarket.length, 3);
  assert.equal(report.totals.settled_sales.organic, 0);
  assert.equal(report.totals.reference_rows.net, 0);
  assert.equal(report.totals.observations.requestsPerOrganic, 3);
});

test('a gap never silently counts as successful coverage or zero work', () => {
  const plan = operatingExample();
  const days = plan.days.map((entry, i) => i === 1 ?
    { ...entry, gap: 'incomplete', requests: null, peakBytes: null, checks: [], flows: [] } : entry);
  const result = retainedGrowth({ ...plan, days }, summary);
  assert.deepEqual([result.measuredDays, result.gapDays, result.status, result.daysMeetingTarget], [29, 1, 'hold', 29]);
  assert.equal(result.budget.completeBudget, false);
  assert.equal(result.days[1].net.observations, 1);
  assert.equal(result.totals.observations.net, 29);
  assert.equal(result.diversity.eligibleDays[0].days, 29);
});
