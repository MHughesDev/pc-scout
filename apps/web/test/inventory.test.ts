import test from 'node:test';
import assert from 'node:assert/strict';
import {
  changeLabel, inventoryUrl, observedStatus, pageReducer, priceKind, shippingLabel,
} from '../src/lib/inventory.js';
import type { ObservedOffer, PageState } from '../src/lib/inventory.js';

const row: ObservedOffer = {
  offerId: 1, observationId: 2, observedMs: 200, provider: 'shop', externalId: 'ram',
  firstSeenMs: 100, lastSeenMs: 200,
  data: {
    title: '32 GB RAM', url: 'https://store.merchant.org/ram', kind: 'part', listingType: 'fixed',
    shipping: 'unknown', price: { amount: 150, currency: 'USD' }, specs: { kind: 'part', category: 'memory' },
  },
};
const previous = { ...row, observationId: 1, observedMs: 100, data: { ...row.data, price: { amount: 160, currency: 'USD' } } };

test('expired, unavailable and old inventory remain historical', () => {
  assert.equal(observedStatus(row, 200), 'Observed');
  assert.equal(observedStatus(row, 86_400_200), 'Over a day old');
  assert.equal(observedStatus({ ...row, data: { ...row.data, quantity: 0 } }, 200), 'Out of stock when seen');
  assert.equal(observedStatus({ ...row, data: { ...row.data, endsAt: new Date(100).toISOString() } }, 200), 'Past end time');
  assert.equal(shippingLabel(row.data), 'Shipping unknown');
});

test('never compare bids with fixed offers or cross currencies', () => {
  const auction = { ...row, data: { ...row.data, listingType: 'auction' as const, currentBid: row.data.price } };
  assert.equal(priceKind(auction.data), 'Current bid');
  assert.equal(changeLabel(row, previous), 'Down $10.00');
  assert.equal(changeLabel(row, auction), undefined);
  assert.equal(changeLabel(row, { ...previous, data: { ...previous.data, price: { amount: 160, currency: 'CAD' } } }), undefined);
  assert.equal(changeLabel(row, { ...previous, offerId: 98 }), undefined);
});

test('empty result, overlapping pages and superseded errors cannot restore stale data', () => {
  const initial: PageState = { request: 1, loading: false, page: { items: [row], next: '200:1' } };
  const loading = pageReducer(initial, { type: 'load', request: 2, append: false });
  assert.equal(loading.page, undefined);
  assert.equal(pageReducer(loading, { type: 'error', request: 1, error: 'late' }), loading);
  assert.equal(pageReducer(loading, { type: 'data', request: 1, history: false, page: initial.page! }), loading);
  const empty = pageReducer(loading, { type: 'data', request: 2, history: false, page: { items: [], next: null } });
  assert.deepEqual(empty.page?.items, []);
  const more = pageReducer(initial, { type: 'load', request: 3, append: true });
  const overlap = { type: 'data' as const, request: 3, page: { items: [row, previous], next: null } };
  assert.equal(pageReducer(more, { ...overlap, history: false }).page?.items.length, 1);
  assert.equal(pageReducer(more, { ...overlap, history: true }).page?.items.length, 2);
});

test('reading inventory cannot start a search or mutate the caller filters', () => {
  const params = new URLSearchParams({ q: 'a&b', category: 'memory' });
  assert.equal(inventoryUrl(params, '200:1'), '/api/inventory?q=a%26b&category=memory&limit=30&before=200%3A1');
  assert.equal(params.has('before'), false);
  assert.equal(inventoryUrl(new URLSearchParams(), undefined, 42), '/api/inventory/42/history?limit=30');
});


test('an explicit lifecycle signal takes precedence over generic age-based copy', () => {
  assert.match(observedStatus({ ...row, lifecycle: {
    state: 'unknown', evidence: 'cache_possible', region: 'US', windowMinutes: 15, verifiedAtMs: null,
  } }), /cached/i);
  assert.match(observedStatus({ ...row, lifecycle: {
    state: 'removed', evidence: 'explicit_removal', region: 'US', windowMinutes: 15, verifiedAtMs: null,
  } }), /removal/i);
});
