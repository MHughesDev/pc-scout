import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { retailProvider } from '../src/catalog/retail.js';
import { bucketFor } from '../src/runtime/rate-limiter.js';
import { startProviderQuality } from '../src/runtime/quality.js';

const context = () => ({
  query: { mode: 'part' as const, q: 'DDR5' }, budgetMs: 8_000, limit: 50,
  signal: new AbortController().signal, now: Date.now, log: () => {},
});

function setup(t: TestContext) {
  for (const [name, value] of Object.entries({ BESTBUY_API_KEY: 'mock', PC_SCOUT_MODE: 'live' })) {
    const old = process.env[name];
    process.env[name] = value;
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
  }
  t.mock.method(bucketFor('api.bestbuy.com', 2, 2), 'acquire', async () => {});
  return (changes = {}) => retailProvider('bestbuy', JSON.stringify({ bestbuy: {
    route: 'api', region: 'US', currency: 'USD', permission: 'collection-comparison-and-history',
    until: new Date(Date.now() + 60_000).toISOString(), ...changes,
  } }));
}

test('Best Buy declines a display-only, expired or mismatched grant and malformed keys before any request', async t => {
  const build = setup(t);
  const network = t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected network'); });
  for (const invalid of [{ permission: 'temporary-display' }, { region: 'CA' }, { host: 'bestbuy.com' },
    { currency: 'CAD' }, { until: new Date(Date.now() - 1).toISOString() }]) {
    await assert.rejects(build(invalid).search(context()), { code: 'fixture_only' });
  }
  const source = build();
  for (const value of ['', '  ', 'one\ntwo']) {
    process.env.BESTBUY_API_KEY = value;
    await assert.rejects(source.search(context()), /credentials|Best Buy key/);
  }
  assert.equal(network.mock.callCount(), 0);
});

const product = (sku: number, extra = {}) => ({
  sku, name: 'DDR5 32GB RAM', url: 'https://www.bestbuy.com/site/ram/' + sku + '.p',
  salePrice: 90, regularPrice: 125, onlineAvailability: true, ...extra,
});

test('Best Buy counts a boundary SKU once and withholds malformed prices and unsupported dates', async t => {
  const build = setup(t);
  let page = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('sort'), 'sku.asc');
    assert.match(params.get('show')!, /priceRestriction/);
    return Response.json({ currentPage: ++page, totalPages: 2, products: page === 1 ? [
      product(91, { upc: '003600029145', priceUpdateDate: '2020-01-01T00:00:00.123Z', shippingCost: 6, freeShipping: true }),
      product(92, { onlineAvailability: false, inStoreAvailability: true, freeShipping: true }),
    ] : [
      product(92), product(101, { upc: 123, onSale: false }), product(102, { priceRestriction: 'MAP' }),
      product(103, { priceUpdateDate: '2026-02-30T12:00:00Z' }), product(104, { salePrice: 5.001 }),
      product(105, { priceUpdateDate: '2999-01-01T00:00:00Z' }),
    ] });
  });
  const quality = startProviderQuality();
  const result = await quality.run(() => build().search(context()));
  const counts = quality.snapshot(result);
  assert.deepEqual([counts.sourceRows, counts.duplicates, counts.extractionRejected, result.pages], [8, 1, 4, 2]);
  assert.equal(result.truncated, true); // contradictory availability at the boundary
  const [first, second, third] = result.listings;
  assert.equal(first?.identifiers?.upc, '003600029145');
  assert.equal(first?.totalPrice?.amount, 96);
  assert.equal(first?.endsAt, undefined);
  assert.equal(second?.availability, undefined);
  assert.equal(second?.totalPrice, undefined);
  assert.equal(third?.discountPct, undefined);
  assert.equal(third?.identifiers?.upc, undefined);
});

test('descending SKU, page drift or key withdrawal leaves prior Best Buy results partial', async t => {
  const build = setup(t);
  for (const reason of ['descending', 'total', 'withdrawal']) {
    process.env.BESTBUY_API_KEY = 'mock';
    let calls = 0;
    const wire = t.mock.method(globalThis, 'fetch', async () => {
      if (reason === 'withdrawal') delete process.env.BESTBUY_API_KEY;
      return Response.json({ currentPage: ++calls, totalPages: calls === 2 && reason === 'total' ? 3 : 2,
        products: [product(calls === 1 ? 200 : 101)] });
    });
    const result = await build().search(context());
    assert.equal(result.truncated, true);
    assert.equal(result.pages, 1);
    assert.equal(calls, reason === 'withdrawal' ? 1 : 2);
    wire.mock.restore();
  }
});
