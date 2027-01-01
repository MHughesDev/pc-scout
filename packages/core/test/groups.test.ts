import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalUrl, dedupeListings, jaccard, normalizeListing, relatedOffers, shingles,
  type Listing, type RawListing,
} from '../src/index.js';

const title = 'Corsair Vengeance 32GB DDR5 2x16GB UDIMM 4800 MT/s CL40 Desktop Memory Kit Retail Edition Black Rev A';
const url = 'https://store.example/offers/12';
const seller = { name: 'Example Store', url: 'https://market.example/users/store-1' };
const identifiers = { upc: '036000291452', sku: 'KIT-A' };

function offer(source: string, patch: Partial<RawListing> = {}): Listing {
  const result = normalizeListing({
    externalId: '12', title, url, seller, identifiers, category: 'memory',
    condition: 'new', price: 100, shippingCost: 5, ...patch,
  }, { kind: 'part', provider: { id: source, name: source, tier: 'T1', region: 'US' } });
  assert.ok(result);
  return result;
}

test('labeled pairs only collapse matching offer references and keep every distinct source', () => {
  type Pair = [string, Partial<RawListing>, Partial<RawListing>];
  const positives: Pair[] = [
    ['tracking', {}, { url: url + '?utm_source=feed&fbclid=456', price: 95 }],
    ['same selected variant', { url: url + '?variant=2&color=red' }, { url: url + '?color=red&variant=2' }],
    ['barcode alias', {}, { identifiers: { sku: identifiers.sku, ean: '0036000291452' } }],
    ['unknown shipping', { shippingCost: undefined }, { shippingCost: undefined }],
    ['explicit free', { shippingCost: 0 }, { shippingCost: undefined, freeShipping: true }],
  ];
  const negatives: Pair[] = [
    ['variant', { url: url + '?variant=1' }, { url: url + '?variant=2' }],
    ['fragment', { url: url + '#red' }, { url: url + '#blue' }],
    ['selector prefix', {}, { url: url + '?reference=KIT-B' }],
    ['store SKU', {}, { identifiers: { ...identifiers, sku: 'KIT-B' } }],
    ['conflicting codes', {}, { identifiers: { ...identifiers, ean: '4006381333931' } }],
    ['missing layout', {}, { structured: { 'Module count': '4' } }],
    ['kit', {}, { title: title.replace('2x16GB', '4x8GB') }],
    ['revision', {}, { title: title.replace('Rev A', 'Rev B') }],
    ['price currency', {}, { currency: 'EUR' }],
    ['unknown shipping', {}, { shippingCost: undefined }],
    ['unequal shipping', {}, { shippingCost: 6 }],
    ['pickup', {}, { localPickupOnly: true }],
    ['condition', {}, { condition: 'used' }],
    ['unknown condition', { condition: undefined }, { condition: undefined }],
    ['other seller', {}, { seller: { ...seller, name: 'Other' } }],
    ['different profiles', {}, { seller: { ...seller, url: seller.url + '0' } }],
    ['anonymous', { seller: undefined }, { seller: undefined }],
    ['auction', { listingType: 'auction' }, { listingType: 'auction' }],
    ['generic page', { url: 'https://example.org/' }, { url: 'https://example.org/' }],
    ['different destinations', {}, { url: 'https://mirror.example/item/12' }],
  ];
  for (const [expected, pairs] of [[1, positives], [0, negatives]] as const) {
    for (const [label, left, right] of pairs) {
      const a = offer('a', left), b = offer('b', right);
      const result = dedupeListings([a, b]);
      assert.equal(result.groups.length, expected, label);
      const sources = [...result.singletons, ...result.groups.flatMap(g => g.sources)];
      assert.deepEqual(sources.map(s => s.id), [a.id, b.id], label);
    }
  }
});

test('the previous shingle threshold admits lookalikes even when titles identify distinct revisions', () => {
  const a = offer('a');
  const b = offer('b', { title: title.replace('Rev A', 'Rev B') });
  assert.ok(jaccard(shingles(a.cleanTitle), shingles(b.cleanTitle)) >= 0.90);
  assert.equal(dedupeListings([a, b]).groups.length, 0);
  assert.equal(relatedOffers([a, b]).size, 0);
  assert.notEqual(canonicalUrl(url + '?tagColor=red'), canonicalUrl(url + '?tagColor=blue'));
  assert.notEqual(canonicalUrl(url + '?color=a&color=b'), canonicalUrl(url + '?color=b&color=a'));
});

test('exact groups preserve sorted primaries, stable IDs, evidence and only comparable native amounts', () => {
  const a = offer('a'), b = offer('b', { price: 95 });
  const group = dedupeListings([a, a, b]).groups[0]!;
  assert.equal(group.primary.id, a.id);
  assert.equal(group.match.kind, 'same_listing');
  assert.equal(group.match.gtin, '00036000291452');
  assert.equal(group.priceBasis, 'with_shipping');
  assert.deepEqual(group.bestPrice, { amount: 100, currency: 'USD' });
  assert.deepEqual(group.sources.map(l => l.id), [a.id, b.id]);
  const reversed = dedupeListings([b, a]).groups[0]!;
  assert.equal(reversed.primary.id, b.id);
  assert.equal(reversed.id, group.id);
  const item = dedupeListings(['a', 'b'].map(s => offer(s, { shippingCost: undefined }))).groups[0]!;
  assert.equal(item.priceBasis, 'item');
  assert.equal(item.bestPrice.amount, 100);
});

test('links based on GTIN or a shared public profile never merge across addresses or chain into larger groups', () => {
  const a = offer('a'), b = offer('b'), c = offer('c', { url: 'https://mirror.example/item/12' });
  const other = offer('d', { seller: { name: 'Another seller' } });
  const product = relatedOffers([a, other]);
  assert.equal(product.get(a.id)?.kind, 'same_product');
  assert.equal(product.get(other.id)?.other.id, a.id);
  const possible = relatedOffers([b, c]);
  assert.equal(possible.get(b.id)?.kind, 'possible_repost');
  assert.equal(possible.get(b.id)?.other.id, c.id);
  assert.equal(possible.get(c.id)?.other.id, b.id);
  const withoutProfile = [a, c].map(l => ({ ...l, seller: { ...l.seller, url: undefined } }));
  assert.equal(relatedOffers(withoutProfile).get(a.id)?.kind, 'same_product');
  assert.equal(relatedOffers([a, b, c]).get(c.id)?.kind, 'same_product');
  const result = dedupeListings([a, b, c, other]);
  assert.deepEqual(result.groups.map(g => g.sources.map(l => l.id)), [[a.id, b.id]]);
  assert.deepEqual(result.singletons.map(l => l.id), [c.id, other.id]);
  const ambiguous = dedupeListings([a, b, offer('a', { externalId: '13' })]);
  assert.equal(ambiguous.singletons.length, 3);
  assert.ok(ambiguous.singletons.every(l => !l.groupId));
});

test('candidate blocking by merchant selector separates a full page of otherwise identical offers', () => {
  const page = Array.from({ length: 500 }, (_, i) => offer('store', {
    externalId: String(i), url: url + '?variant=' + i,
  }));
  const mirror = offer('feed', { url: url + '?variant=475&utm_medium=list' });
  const results = dedupeListings([...page, mirror]);
  assert.equal(results.singletons.length, 499);
  assert.deepEqual(results.groups.map(g => g.sources.map(l => l.id)), [['store:475', 'feed:12']]);
  assert.equal(relatedOffers(page).size, 0);
});
