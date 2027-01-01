import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retailProvider } from '../src/catalog/retail.js';
import { startProviderQuality } from '../src/runtime/quality.js';

test('Woot Computers follows local pages, skips variable, gated and expired deals, and keeps sold-out evidence', async t => {
  for (const [key, v] of Object.entries({ PC_SCOUT_MODE: 'live', WOOT_API_KEY: 'mock' })) {
    const before = process.env[key];
    process.env[key] = v;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
  const offer = {
    OfferId: 'offer', Title: 'DDR5 RAM 32GB', Url: 'https://computers.woot.com/offers/ram',
    EndDate: '2030-02-02T00:00:00Z', IsAvailableOnMobileAppOnly: false, IsSoldOut: false,
    SalePrice: { Minimum: 100, Maximum: 100 }, ListPrice: [{ Minimum: 150, Maximum: 150 }],
  };
  let page = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('x-api-key'), 'mock');
    assert.equal(url, 'https://developer.woot.com/feed/Computers?page=' + ++page);
    return Response.json(page === 1 ? { Items: [
      offer, { ...offer, OfferId: 'mobile', IsAvailableOnMobileAppOnly: true },
      { ...offer, OfferId: 'past', EndDate: '2020-01-01T00:00:00Z' },
      ...Array.from({ length: 97 }, (_, i) => ({ ...offer, OfferId: 'range' + i, SalePrice: { Minimum: 1, Maximum: 12 } })),
    ] } : [offer, { ...offer, OfferId: 'sold', IsSoldOut: true }]);
  });
  const source = retailProvider('woot', JSON.stringify({ woot: {
    route: 'api', permission: 'collection-comparison-and-history', region: 'US', currency: 'USD',
    until: new Date(Date.now() + 60_000).toISOString(),
  } }));
  const quality = startProviderQuality();
  const result = await quality.run(() => source.search({
    signal: new AbortController().signal, query: { mode: 'part', q: 'DDR5' }, limit: 5, budgetMs: 5000,
    now: () => Date.UTC(2026, 0, 1), log: () => {},
  }));
  assert.equal(result.pages, 2);
  assert.equal(result.listings.length, 2);
  assert.equal(result.listings[0]?.price.amount, 100);
  assert.equal(result.listings[0]?.originalPrice?.amount, 150);
  assert.equal(result.listings[0]?.totalPrice, undefined);
  assert.equal(result.listings[1]?.quantity, 0);
  assert.deepEqual(quality.snapshot(result).reasons, { not_offer: 2, missing_price: 97 });
});
