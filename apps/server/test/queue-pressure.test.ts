import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pressure } from '../bench/queue-pressure.mjs';

test('a stalled urgent job loses the last reservation despite a valid earlier lease', async () => {
  const outcome = await pressure(32);
  assert.equal(outcome.staleRejected, 1);
  assert.deepEqual(outcome.awards, ['synthetic-0001', 'synthetic-0002', 'synthetic-0003', 'synthetic-0004']);
});

test('serial and simulated centralized reservations protect the first claimant', async () => {
  for (const mode of ['single', 'authority']) {
    const outcome = await pressure(32, mode);
    assert.deepEqual(outcome.awards, ['synthetic-0000', 'synthetic-0001', 'synthetic-0002', 'synthetic-0003']);
    assert.equal(outcome.staleRejected, 1);
    assert.equal(outcome.missed, 0);
    assert.ok(outcome.commitP95 > 0);
  }
  await assert.rejects(pressure(1001));
});
