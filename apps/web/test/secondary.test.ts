import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeListing } from '@pc-scout/core';
import { auctionText, offerDetails, priceText } from '../src/lib/format.js';
import { changeLabel, priceKind, type ObservedOffer } from '../src/lib/inventory.js';
import { toSearchQuery, DEFAULT_DRAFT } from '../src/lib/query.js';
import { copyFilters } from '../src/lib/saved.js';

test('bulk labels reach live prices, old snapshots and history without spurious unit deltas', () => {
  const listing = normalizeListing({
    title: 'Mixed pallets', price: 220, currency: 'USD', externalId: 'a', isLot: true,
    auction: { currentBid: 200, bids: 2 }, buyerPremiumPercent: 15, endsOn: '2024-04-01',
    url: 'https://merchant.example.org/offer',
  }, { provider: { id: 'a', name: 'Auction', tier: 'T1' }, kind: 'pc' })!;
  assert.match(priceText(listing), /Whole lot · count unknown.*\$200/);
  assert.match(offerDetails(listing), /Buyer premium 15%/);
  assert.match(auctionText(listing), /Ended 2024-04-01 UTC · time unknown/);
  const row: ObservedOffer = {
    offerId: 1, observationId: 2, firstSeenMs: 100, lastSeenMs: 200, observedMs: 200, externalId: 'a', provider: 'test',
    data: { title: 'Desktops', url: listing.url, price: listing.price, currentBid: listing.price, kind: 'pc',
      listingType: 'auction', shipping: 'pickup', specs: { kind: 'pc' }, flags: ['lot'] },
  };
  assert.match(priceKind(row.data), /Whole lot · count unknown · Current bid/);
  assert.match(priceKind({ ...row.data, lotSize: 5 }), /Whole lot of 5/);
  assert.equal(changeLabel(row, { ...row, observationId: 1 }), undefined);
});

test('pickup queries require a complete location and round-trip through saved filters', () => {
  const draft = { ...DEFAULT_DRAFT, pickupCountry: 'US', postalCode: '64843', radiusKm: 50 };
  const query = toSearchQuery(draft);
  assert.deepEqual(query.countries, ['US']);
  assert.deepEqual(query.regions, ['US']);
  assert.equal(query.radiusKm, 50);
  assert.equal(copyFilters({ ...query, mode: 'pc' })?.pickupCountry, 'US');
  assert.equal(toSearchQuery({ ...draft, pickupCountry: undefined }).postalCode, undefined);
});

test('read warnings take priority over the active flag on every offer card', async () => {
  const { stockLabel } = await import('../src/lib/format.js');
  assert.match(stockLabel({ availability: 'active', readWarning: 'cached' })!, /Cached result · stock unverified/);
  assert.match(stockLabel({ availability: 'active', readWarning: 'incomplete' })!, /Incomplete read · stock unverified/);
  assert.match(stockLabel({ availability: 'active' })!, /reported available/);
  assert.equal(stockLabel({}), undefined);
});
