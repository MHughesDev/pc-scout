import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessLifecycle, normalizeListing, offerCandidate, type RawListing } from '@pc-scout/core';
import { observation } from '../src/inventory/observation.js';
import { transition } from '../src/alerts/transitions.js';
import { defaultRule, detect } from '../src/alerts/rules.js';

const at = Date.UTC(2026, 5, 1);
function sample(patch: Partial<RawListing>, time = at, completed = true, cacheHits = 0) {
  const listing = normalizeListing({
    externalId: 'one', title: 'DDR5 2x16 GB desktop memory', url: 'https://merchant.org/kit',
    price: 159, currency: 'USD', condition: 'new', ...patch,
  }, { provider: { id: 'store', name: 'Store', tier: 'T1' }, kind: 'part' })!;
  const data = observation(listing)!.snapshot;
  const lifecycle = assessLifecycle(data, { startedMs: time, finishedMs: time, observedMs: time,
    completed, requests: 1, cacheHits, inconsistent: false }, time);
  return { data, time, lifecycle, matched: true };
}

test('only a measured, explicit discontinuation withdraws the listing with this reason', () => {
  const active = sample({ availability: 'active' }, at - 1);
  const explicit = sample({ availability: 'discontinued' });
  assert.equal(explicit.lifecycle.evidence, 'explicit_discontinuation');
  assert.equal(offerCandidate(explicit.data, at), false);
  assert.equal(transition(explicit, active)?.stock, 'discontinued');
  assert.equal(transition(sample({ availability: 'removed' }), active)?.stock, 'removed');
  assert.equal(transition(sample({ quantity: 0 }), active)?.stock, 'unavailable');
  assert.equal(transition(sample({ title: 'SOLD discontinued' }), active)?.stock, 'unknown');
  assert.equal(transition(sample({ availability: 'discontinued', quantity: 1 })), undefined);
  for (const row of [sample({ availability: 'discontinued' }, at, false),
    sample({ availability: 'discontinued' }, at, true, 1)]) assert.equal(transition(row, active), undefined);
});

test('a return requires explicit availability of the same variant and an ordered withdrawal', () => {
  const old = sample({ availability: 'unavailable' }, at - 1);
  const fresh = sample({ availability: 'active' });
  assert.equal(transition(fresh, old)?.stock, 'restocked');
  assert.equal(transition(sample({}), old)?.stock, 'unknown');
  assert.equal(transition(sample({ title: 'Another kit', availability: 'active' }), old)?.stock, 'active');
  assert.equal(transition(fresh, fresh), undefined);
  const classify = (prior: typeof old) => detect({ ...defaultRule, enabled: true }, fresh, prior, true, false, 'USD', at);
  assert.equal(classify(old)[0]?.kind, 'restock');
  assert.deepEqual(classify(sample({}, at - 1)), []);
  assert.equal(transition(fresh, sample({ price: 170 }, at - 1))?.movement, 'down');
  assert.equal(transition(fresh, sample({ price: 120 }, at - 1))?.movement, 'up');
  assert.equal(transition(fresh, sample({ price: 120 }, at - 1), true)?.movement, 'unknown');
});
