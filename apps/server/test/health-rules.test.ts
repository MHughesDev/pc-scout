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
