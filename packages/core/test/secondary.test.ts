import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assessLifecycle, buildCohort, dedupeListings, endDayPassed, normalizeListing,
  passesQuery, sortListings, validEndDay, type RawListing,
} from '../src/index.js';

function make(id: string, extra: Partial<RawListing> = {}) {
  return normalizeListing({
    title: 'DDR5 2x16GB RAM', price: 125, externalId: id, shippingCost: 0, condition: 'used',
    identifiers: { mpn: 'ABC123' }, seller: { name: 'Hardware' }, url: 'https://shop.example.org/ram',
    ...extra,
  }, { provider: { id, name: id, tier: 'T1', region: 'US' }, kind: 'part' })!;
}

test('whole lots cannot win unit comparisons even without a bulk keyword', () => {
  const lot = make('bulk', { lotSize: 8, quantity: 3, price: 10 });
  const unit = make('kit', { quantity: 8 });
  assert.equal(unit.isLot, undefined);
  assert.equal(lot.quantity, 3);
  assert.equal(lot.lotSize, 8);
  assert.equal(lot.lotSizeSource, 'structured');
  assert.equal(lot.price.amount, 10);
  assert.equal(lot.specs.memory?.modules, 2);
  assert.ok(lot.flags.includes('lot'));
  assert.equal(passesQuery(lot, { mode: 'part', excludeLots: true }), false);
  assert.equal(buildCohort([lot]).prices.size, 0);
  assert.equal(dedupeListings([lot, unit]).groups.length, 0);
  assert.equal(sortListings([lot, unit], 'price_asc')[0], unit);
  assert.equal(sortListings([lot, unit], 'total_price_asc')[0], unit);
});

test('title evidence, contradictory counts, packs, kit size and lot numbers remain distinct', () => {
  for (const title of ['Lot of 8 PCs', 'LOT OF (8) Laptops', '8-unit lot', 'Lot de 8 ordinateurs', '8x servers']) {
    const row = make('lot', { title });
    assert.equal(row.lotSize, 8, title);
    assert.equal(row.lotSizeSource, 'title');
  }
  for (const title of ['Lot #125', 'Lot of 5 or lot of 7', 'Lot of 4GB DIMMs', '2x16GB DDR5', '2x 1TB SSD', 'Lot of 1,000']) {
    assert.equal(make('x', { title }).lotSize, undefined, title);
  }
  assert.equal(make('x', { title: 'Mixed pallet of desktops' }).isLot, true);
  assert.equal(make('x', { title: 'Lot of 3 laptops', lotSize: 5 }).lotSize, 5);
});

test('reserve, current bid, buy-now, pickup and quoted premium remain independent', () => {
  const row = make('sale', { isLot: true, price: 80, localPickupOnly: true, auction: {
    bids: 3, currentBid: 54, buyItNow: 80, reserveMet: false,
  }, buyerPremiumPercent: 10, buyerPremium: { amount: 5.4, currency: 'USD' }, warrantyTerms: 'None' });
  assert.equal(row.price.amount, 54);
  assert.equal(row.totalPrice, undefined);
  assert.equal(row.auction?.reserveMet, false);
  assert.equal(row.auction?.buyItNow?.amount, 80);
  assert.equal(row.pickupAvailable, true);
  assert.equal(row.buyerPremiumPercent, 10);
  assert.equal(row.buyerPremium?.amount, 5.4);
  assert.equal(row.warrantyTerms, 'None');
  const bad = make('bad', { buyerPremiumPercent: -5, buyerPremium: { amount: 5, currency: 'CAD' },
    pickupTerms: 'Email contact@example.org', lotSize: 0, damageNotes: '<html>' });
  assert.equal(bad.buyerPremium, undefined);
  assert.equal(bad.buyerPremiumPercent, undefined);
  assert.equal(bad.pickupTerms, undefined);
  assert.equal(bad.lotSize, undefined);
  assert.equal(bad.damageNotes, undefined);
});

test('UTC day precision never implies an exact hour, expiry still survives history reads', () => {
  assert.equal(validEndDay('2026-02-29'), false);
  const date = '2026-06-01';
  const at = Date.parse('2026-06-02T00:00:00Z');
  assert.equal(endDayPassed(date, at - 1), false);
  assert.equal(endDayPassed(date, at), true);
  const read = { startedMs: at - 4, observedMs: at - 3, finishedMs: at - 2,
    completed: true, requests: 1, cacheHits: 0, inconsistent: false };
  assert.equal(assessLifecycle({ endsOn: date }, read, at).state, 'ended');
  const past = make('auction', { auction: {}, endsOn: '2000-02-01' });
  assert.equal(passesQuery(past, { mode: 'part' }), false);
  const future = make('auction', { auction: {}, endsOn: '2099-02-01' });
  assert.equal(passesQuery(future, { mode: 'part' }), true);
  assert.equal(passesQuery(future, { mode: 'part', endingWithinHours: 24 }), false);
});
