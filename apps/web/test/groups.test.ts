import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedupeListings, normalizeListing, type RawListing, type ResultRow } from '@pc-scout/core';
import { groupPrice, offerPage, relationText } from '../src/lib/offer-groups.js';

function item(id: string, patch: Partial<RawListing> = {}) {
  const result = normalizeListing({
    externalId: '1', title: 'DDR5 2x16GB UDIMM', url: 'https://store.example/item/1',
    condition: 'new', price: 90, shippingCost: 10, identifiers: { gtin: '036000291452' },
    seller: { name: 'Seller A', url: 'https://market.example/shop/a' }, ...patch,
  }, { kind: 'part', provider: { name: id, id, tier: 'T1' } });
  assert.ok(result);
  return result;
}

test('ungrouping the final page preserves every underlying source and can be reversed locally', () => {
  const offers = [item('first'), item('second', { price: 70 }), item('third', { price: 80 })];
  const group = dedupeListings(offers).groups[0]!;
  const snapshot: ResultRow[] = JSON.parse(JSON.stringify([item('other', { identifiers: undefined }), group]));
  const collapsed = offerPage(snapshot, true, true);
  assert.equal(collapsed.rows.length, 2);
  assert.equal(collapsed.count, 4);
  assert.match(groupPrice(group), /Lowest with shipping.*80\.00 USD/);
  const open = offerPage(snapshot, false, true);
  assert.deepEqual(open.rows.map(row => row.id), ['other:1', 'first:1', 'second:1', 'third:1']);
  assert.deepEqual(open.rows.map(row => 'price' in row && row.price.amount), [90, 90, 70, 80]);
  assert.equal(open.relations.size, 0);
  assert.deepEqual(offerPage(snapshot, true, true), collapsed);
  const unknown = dedupeListings(['a', 'b'].map(id => item(id, { shippingCost: undefined }))).groups[0]!;
  assert.match(groupPrice(unknown), /item only.*90\.00 USD.*Shipping unknown/);
});

test('advisory matches explain evidence only for rows on the final page', () => {
  const a = item('a'), b = item('b', { url: 'https://other.example/offers/1' });
  assert.equal(offerPage([a], true, true).relations.size, 0);
  assert.equal(offerPage([a, b], true, false).relations.size, 0);
  const page = offerPage([a, b], true, true);
  assert.equal(page.rows.length, 2);
  assert.equal(page.relations.get(b.id)?.other.id, a.id);
  assert.match(relationText(page.relations.get(a.id)!), /Possible repost.*profile.*GTIN 00036000291452/);
  const differentSeller = item('c', { seller: { name: 'Seller C' } });
  const relation = offerPage([a, differentSeller], true, true).relations.get(a.id)!;
  assert.match(relationText(relation), /Shared product code/);
  assert.equal(relation.other.id, differentSeller.id);
});
