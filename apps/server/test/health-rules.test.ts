import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Ledger } from '../src/inventory/ledger.js';
import { LEASE_MS } from '../src/saved/queue.js';
import { evaluate, expectedWindows, type Check } from '../src/inventory/health-rules.js';

const now = Date.UTC(2026, 6, 1);
const provider = 'ebay-us';
const policy = new Map([['*', 30], ['@ebay-us', 5]]);
function fixture(t: TestContext) {
  const ledger = new Ledger(':memory:', new Set([provider]), policy);
  t.after(() => ledger.close());
  const saved = ledger.saved.save({ name: 'Private', query: {
    mode: 'part', category: 'memory', q: 'DDR5', includeProviders: [provider],
  }, intervalMinutes: 15, enabled: true }, undefined, now, () => 0);
  return { ledger, saved, db: ledger['db'] };
}

test('provider targets respect the configured cadence, lease, cooldown and maintenance pause', t => {
  const { ledger, saved, db } = fixture(t);
  const window = () => expectedWindows(db, now, policy).get(provider)!;
  assert.deepEqual(window(), {
    provider, schedule: 'active', cadenceMs: 900_000, targetMs: 300_000,
    expectedMs: 900_000 + LEASE_MS, nextMs: now,
  });
  assert.equal(expectedWindows(db, now, new Map([['US', 2]])).get(provider)?.targetMs, null);
  ledger.queue.claim(now);
  assert.equal(window().nextMs, now + LEASE_MS);
  ledger.queue.cooldown(provider, now, 4 * LEASE_MS);
  assert.equal(window().nextMs, now + 4 * LEASE_MS);
  ledger.saved.pause(saved.id, saved.revision);
  assert.deepEqual([window().schedule, window().expectedMs, window().nextMs], ['paused', null, null]);
  assert.doesNotMatch(JSON.stringify(window()), /Private|DDR5/);
});

const cadence = 900_000;
const checks = (...kinds: Check['kind'][]): Check[] => kinds.map((kind, i) => ({
  kind, started: now + cadence * i, at: now + cadence * i + 1,
}));

test('sparse histories, burst, ongoing outage and measured recovery have distinct states', t => {
  const window = expectedWindows(fixture(t).db, now, policy).get(provider)!;
  const rows = checks('rows', 'failure', 'failure', 'failure', 'unknown', 'rows');
  const measure = (n: number) => evaluate(window, rows.slice(0, n), rows[n - 1]!.at);
  assert.equal(measure(2).status, 'sparse');
  const current = measure(4);
  assert.equal(current.status, 'open');
  assert.deepEqual(current.signals.map(s => s.reason).sort(), ['failure', 'overdue']);
  assert.equal(current.signals.find(s => s.reason === 'failure')?.state, 'new');
  const ongoing = measure(5);
  assert.equal(ongoing.signals.length, 2);
  assert(ongoing.signals.every(s => s.state === 'ongoing'));
  assert.equal(ongoing.lastComplete, now);
  assert.deepEqual(measure(5), ongoing);
  const resolved = measure(6);
  assert.equal(resolved.status, 'resolved');
  assert(resolved.signals.every(s => s.resolvedMs === rows[5]!.at));
  const paused = evaluate({ ...window, schedule: 'paused' }, rows, rows[5]!.at);
  assert.equal(paused.status, 'paused');
  assert.equal(paused.signals.length, 0);
});

test('empty catalogs require a nonempty reference and repeated layout errors need investigation', t => {
  const window = expectedWindows(fixture(t).db, now, policy).get(provider)!;
  const report = (...kinds: Check['kind'][]) => evaluate(window, checks(...kinds), now + kinds.length * cadence);
  assert.equal(report('empty', 'empty', 'empty').status, 'quiet');
  const empty = report('rows', 'rows', 'rows', 'empty', 'empty', 'empty', 'empty');
  assert.deepEqual(empty.signals.map(s => [s.reason, s.support]), [['empty', 4]]);
  const layout = report('layout', 'layout', 'layout', 'unknown');
  assert.deepEqual(layout.signals.map(s => s.reason), ['layout']);
  assert.equal(report('layout', 'layout', 'layout', 'rows').status, 'resolved');
});

test('scheduled database reports a cached success as overdue and clears it only on a complete read', async t => {
  const { ledger, db } = fixture(t);
  const record = (time: number, cached = false) => {
    ledger.queue.finish(ledger.queue.claim(time)!, {
      id: 'unused', mode: 'live', kind: 'part', startedMs: time, finishedMs: time + 1, outcome: 'completed',
      providers: [{ providerId: provider, tier: 'T1', name: 'fixture', cost: 'free_open', state: 'done',
        pages: 1, kept: 0, fetched: 0, elapsedMs: 1, quality: {
          requests: cached ? 0 : 1, cacheHits: Number(cached), sourceRows: 0, extractionRejected: 0,
          duplicates: 0, capped: 0, layoutErrors: 0, reasons: {}, unavailable: 0,
        } }], batches: new Map(),
    });
  };
  for (let i = 0; i < 3; i++) record(now + cadence * i);
  record(now + cadence * 3, true);
  const at = now + 4 * cadence;
  const before = db.prepare('SELECT total_changes() AS n').get()!.n;
  const outage = (await ledger.measure(at)).incidents;
  const affected = outage.providers[0]!;
  assert.deepEqual([outage.tracking, affected.measured, affected.sampled, affected.status], [true, 3, 4, 'open']);
  assert.deepEqual(affected.signals.map(s => s.reason), ['overdue']);
  assert.equal(affected.lastComplete, now + 2 * cadence);
  assert.deepEqual((await ledger.measure(at)).incidents, outage);
  assert.equal(db.prepare('SELECT total_changes() AS n').get()!.n, before);
  record(at);
  const restored = (await ledger.measure(at + 1)).incidents.providers[0]!;
  assert.equal(restored.status, 'resolved');
  assert.equal(restored.signals[0]?.resolvedMs, at + 1);
});
