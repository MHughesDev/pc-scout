import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCohort, dedupeListings, normalizeListing, scoreListings, sortListings, specSignature } from '../src/index.js';
import type { RawListing } from '../src/index.js';

const kit = (id: string, price: number, extra: Partial<RawListing> = {}, provider = 'store') =>
  normalizeListing({
    externalId: id, url: 'https://shop.example/' + id, title: 'Corsair DDR5-4800 2x16GB UDIMM CL40 RAM Kit',
    price, condition: 'new', shippingCost: 0, seller: { name: 'Store' }, identifiers: { mpn: 'ABC' }, ...extra,
  }, { provider: { id: provider, name: provider, tier: 'T1', region: 'US' }, kind: 'part' })!;

test('item, delivered and unconvertible prices have separate sorting behavior', () => {
  const cheap = kit('cheap', 80, { shippingCost: 40 });
  const known = kit('complete', 100);
  const unknown = kit('unknown', 1, { shippingCost: undefined });
  const unavailable = kit('isk', 5, { currency: 'ISK' });
  const offers = [unavailable, unknown, known, cheap];
  const ids = (ls: typeof offers) => ls.map(l => l.externalId);
  assert.deepEqual(ids(sortListings(offers, 'price_asc')), ['unknown', 'cheap', 'complete', 'isk']);
  assert.deepEqual(ids(sortListings(offers, 'price_desc')), ['complete', 'cheap', 'unknown', 'isk']);
  assert.deepEqual(ids(sortListings(offers, 'total_price_asc')), ['complete', 'cheap', 'isk', 'unknown']);
});

test('cohorts require like condition, region, format, layout and complete delivery costs', () => {
  const low = kit('a', 70);
  const otherLayout = kit('x', 20, { title: 'Corsair DDR5-4800 4x8GB UDIMM CL40 RAM Kit' });
  const unknown = kit('unknown', 30, { shippingCost: undefined });
  const duplicate = kit('dup', 70, { url: low.url + '?utm_source=other' });
  const offers = [low, duplicate, kit('b', 100), kit('c', 130), unknown, otherLayout,
    kit('d', 10, { listingType: 'auction' }), kit('e', 10, { condition: 'broken' }),
    kit('f', 25, { location: { country: 'NZ' } }), kit('g', 5, { currency: 'ISK' })];
  const cohort = buildCohort(offers);
  assert.deepEqual(cohort.prices.get(specSignature(low)!), [70, 100, 130]);
  scoreListings(offers, { mode: 'part' }, cohort);
  assert.equal(low.score.valueDeltaPct, 30);
  assert.equal(unknown.score.valueDeltaPct, undefined);
  assert.equal(otherLayout.score.valueDeltaPct, undefined);
});

test('shared identifiers cannot collapse unrelated sellers, conditions or variants', () => {
  const first = kit('a', 100);
  const same = kit('reference', 90, { url: first.url + '?utm_medium=listing' }, 'deals');
  const variants = [
    kit('b', 100, { seller: { name: 'Another' } }),
    kit('c', 100, { condition: 'used' }),
    kit('d', 100, { title: 'Corsair DDR5-4800 4x8GB UDIMM CL40 RAM Kit' }),
    kit('e', 100, { listingType: 'auction' }),
    kit('f', 100, { url: first.url + '?variant=other' }),
  ];
  const { groups, singletons } = dedupeListings([first, first, same, ...variants]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.primary.id, first.id);
  assert.equal(groups[0]?.bestPrice.amount, 90);
  assert.equal(groups[0]?.sources.length, 2);
  assert.deepEqual(singletons.map(l => l.id), variants.map(l => l.id));
});
