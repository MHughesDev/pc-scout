import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeListing } from '@pc-scout/core';
import { observation } from '../src/inventory/observation.js';
import { defaultRule, deliveryTime, detect, isRule, type Sample } from '../src/alerts/rules.js';

const now = Date.UTC(2026, 1, 28, 23);
const minute = 60_000;
const rule = { ...defaultRule, enabled: true };

function sample(amount: number, time = now): Sample {
  const listing = normalizeListing({
    externalId: '123', title: 'Desktop DDR5 32 GB', url: 'https://store.merchant.org/kit',
    price: amount, currency: 'USD', availability: 'active', condition: 'new', shippingCost: 5,
  }, { provider: { id: 'shop', name: 'Store', tier: 'T1' }, kind: 'part' })!;
  return {
    data: observation(listing)!.snapshot, time, matched: true,
    lifecycle: { state: 'verified_active', evidence: 'explicit_active', windowMinutes: 5, verifiedAtMs: time, region: 'US' },
  };
}

test('one reason per price observation, native comparable costs only', () => {
  const old = sample(200, now - minute);
  const current = sample(190);
  assert.equal(detect(rule, current, old, true, false, 'USD', now)[0]?.kind, 'drop');
  const matched = detect({ ...rule, target: 190 }, current, old, true, false, 'USD', now);
  assert.equal(matched.length, 1);
  assert.equal(matched[0]?.kind, 'target');
  assert.deepEqual(detect(rule, current, old, true, true, 'USD', now), []); // 10 / 205 < 5%
  assert.deepEqual(detect(rule, current, old, true, false, 'CAD', now), []);
  assert.deepEqual(detect(rule, current, old, true, false, 'USD', now - 1), []);
  assert.deepEqual(detect(rule, { ...current, matched: false }, old, true, false, 'USD', now), []);
  current.data.condition = undefined;
  assert.equal(detect(rule, current, old, true, false, 'USD', now)[0]?.kind, 'new');
  current.data.title = 'Different kit';
  assert.equal(detect({ ...rule, newOffers: false }, current, old, true, false, 'USD', now).length, 0);
});

test('only explicit stock can reactivate a withdrawn offer, and a stale sample cannot notify', () => {
  const old = sample(220, now - minute);
  old.lifecycle.state = 'removed';
  const current = sample(120);
  assert.equal(detect(rule, current, old, true, false, 'USD', now)[0]?.kind, 'restock');
  for (const state of ['stale', 'ended', 'unavailable', 'removed', 'unknown'] as const) {
    current.lifecycle.state = state;
    assert.deepEqual(detect(rule, current, old, true, false, 'USD', now), []);
  }
});

test('a new bid, rising bid and auction reset cannot be counted as price drops', () => {
  const old = sample(120, now - minute);
  old.data.listingType = 'auction';
  for (const amount of [119, 120, 125]) {
    const current = sample(amount);
    current.data.listingType = 'auction';
    current.data.currentBid = current.data.price;
    current.data.endsAt = new Date(now + 90 * minute).toISOString();
    const changes = detect({ ...rule, target: 125 }, current, old, true, false, 'USD', now);
    assert.deepEqual(changes.map(c => c.kind), ['deadline']);
    assert.equal(changes[0]?.due, now + 30 * minute);
    assert.equal(changes[0]?.basis, 'bid');
    assert.deepEqual(detect(rule, current, old, true, false, 'USD', now + 90 * minute), []);
    assert.deepEqual(detect({ ...rule, quietStart: 1320, quietEnd: 360 }, current, old, true, false, 'USD', now), []);
  }
});

test('whole-minute UTC windows handle midnight, exact boundaries and short days', () => {
  const quiet = { ...rule, quietStart: 22 * 60, quietEnd: 6 * 60 };
  assert.ok(isRule(quiet));
  const end = Date.UTC(2026, 2, 1, 6);
  assert.equal(deliveryTime(now - 60 * minute, quiet), end);
  assert.equal(deliveryTime(now + 60 * minute, quiet), end);
  assert.equal(deliveryTime(end, quiet), end);
  assert.equal(deliveryTime(end - 1, quiet), end);
  assert.equal(deliveryTime(now, { ...rule, quietStart: 22 * 60, quietEnd: 23 * 60 + 5 }), now + 5 * minute);
  for (const bad of [{ dropPercent: -1 }, { target: Infinity }, { deadlineMinutes: 0 },
    { quietStart: 10 }, { quietStart: 1, quietEnd: 1 }, { webhook: 'private' }]) {
    assert.equal(isRule({ ...rule, ...bad }), false);
  }
});
