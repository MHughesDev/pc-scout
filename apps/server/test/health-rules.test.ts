import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Ledger } from '../src/inventory/ledger.js';
import { LEASE_MS } from '../src/saved/queue.js';
import { expectedWindows } from '../src/inventory/health-rules.js';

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
