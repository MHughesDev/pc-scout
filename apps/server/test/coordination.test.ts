import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { authority, seed, ttl } from '../bench/coordination/authority.mjs';

test('synthetic authority fences both dispatch and outbox, with one spent slot per lease', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  seed(db, 4, 3);
  let now = 100;
  const store = authority(db, () => now);
  const first = store.claim(1, 'a');
  assert.equal(store.claim(1, 'b'), undefined);
  assert.equal(store.accept(first, 5), 'stale');
  assert.ok(store.dispatch(first));
  assert.equal(store.dispatch(first), false);
  now += ttl;
  const other = store.claim(1, 'b');
  assert.equal(store.accept(first, 5), 'stale');
  assert.ok(store.dispatch(other));
  assert.equal(store.accept(other, 6), 'accepted');
  assert.equal(store.accept(other, 6), 'duplicate');
  assert.throws(() => store.accept(other, 7), /Conflicting/);
  assert.equal(store.claim(1, 'a'), undefined);
  assert.equal(store.acknowledge(1, first.generation), false);
  assert.equal(store.next().price, 6);
  assert.ok(store.acknowledge(1, other.generation));
  const last = store.claim(2, 'a');
  store.revoke(2);
  assert.equal(store.dispatch(last), false);
  assert.equal(store.claim(3, 'b'), undefined);
  assert.equal(store.report().spent, 3);
  assert.equal(store.report().accepted, 1);
  now--;
  assert.throws(() => store.claim(4, 'b'), /Clock/);
});

test('synthetic local outage and acknowledgment loss preserve exact ledger parity after reopen', async () => {
  const { rehearse } = await import('../bench/coordination/trial.mjs');
  const rows = await rehearse();
  assert.equal(rows.capacity, 72);
  assert.equal(rows.spent, 72);
  assert.equal(rows.staleRejected, 16);
  assert.equal(rows.unavailable, 24);
  assert.equal(rows.revocations, 16);
  assert.equal(rows.duplicateResults, 8);
  assert.equal(rows.lostAcknowledgments, 16);
  assert.equal(rows.replayed, 8);
  assert.equal(rows.appended, 48);
  assert.equal(rows.delivered, 48);
  assert.ok(rows.maxRecoveryLagMs > 0);
});

test('local threaded clients deliver exactly the same accepted population as the logical trial', async () => {
  const { rehearse } = await import('../bench/coordination/trial.mjs');
  const result = await rehearse(true);
  assert.equal(result.topology, 'two-local-threads');
  assert.equal(result.accepted, 48);
  assert.equal(result.delivered, result.appended);
  assert.equal(result.spent, result.capacity);
  assert.equal(result.duplicateResults, 8);
  assert.equal(result.replayed, 8);
  assert.equal(result.staleRejected, 16);
  assert.equal(result.maxRecoveryLagMs, 729_640);
});
