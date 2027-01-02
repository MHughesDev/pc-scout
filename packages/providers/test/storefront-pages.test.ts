import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { normalizeMany, type RawListing, type SearchContext } from '@pc-scout/core';
import { startProviderQuality } from '../src/runtime/quality.js';
import { collectShopifyProducts, fetchShopifyProducts } from '../src/transports/shopify.js';
import { collectWooProducts } from '../src/transports/woocommerce.js';

function mock(t: TestContext, id: string, respond: (url: URL) => Response) {
  const domain = id + '.example.org';
  const requests: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://' + domain);
    if (url.pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /\n');
    requests.push(url);
    return respond(url);
  });
  const progress: Parameters<NonNullable<SearchContext['progress']>>[0][] = [];
  const ctx: SearchContext = {
    query: { mode: 'part', q: 'DDR5', currency: 'JPY' }, signal: new AbortController().signal,
    limit: 10, budgetMs: 5000, now: Date.now, log: () => {}, progress: (p) => progress.push(p),
  };
  return { ctx, requests, progress, store: { domain, providerId: id, currency: 'USD', rateLimit: { rps: 20 } } };
}

function normalize(rows: RawListing[]) {
  return normalizeMany(rows, { kind: 'part', provider: { id: 'merchant', name: 'Merchant', tier: 'T4' } });
}

test('Shopify scopes options and money to the variant, validates identifiers and skips unsupported offers', async t => {
  const { ctx, store } = mock(t, 'shop-variants', () => Response.json({ products: [{
    id: 1, title: 'DDR5', handle: 'kit', body_html: 'A choice of 16GB and 32GB kits', variants: [
      { id: 11, option1: '32GB', option2: 'Black', sku: ' DDR5-32 ', barcode: '012345678912',
        price: '99.50', compare_at_price: '125', inventory_management: 'shopify', inventory_quantity: 4, available: true },
      { id: 12, title: '16GB', barcode: '012345678913', inventory_quantity: 8, price: '65.00', compare_at_price: '60' },
      { id: 13, price: '25', currency: 'CAD' }, { id: 14, price: 9900 },
      { id: 15, price: '1', requires_selling_plan: true },
    ],
  }] }));
  const quality = startProviderQuality();
  const raw = await quality.run(() => collectShopifyProducts(ctx, store));
  const listings = normalize(raw);
  assert.equal(listings.length, 2);
  const [first, second] = listings;
  assert.equal(first?.title, 'DDR5 · 32GB / Black');
  assert.equal(first?.description, undefined);
  assert.equal(first?.url, 'https://shop-variants.example.org/products/kit?variant=11');
  assert.deepEqual(first?.price, { amount: 99.5, currency: 'USD' });
  assert.equal(first?.discountPct, 20);
  assert.equal(first?.totalPrice, undefined);
  assert.deepEqual(first?.identifiers, { sku: 'DDR5-32', gtin: '012345678912' });
  assert.equal(first?.quantity, 4);
  assert.equal(second?.quantity, undefined);
  assert.equal(second?.availability, undefined);
  assert.equal(second?.originalPrice, undefined);
  assert.equal(second?.identifiers?.gtin, undefined);
  assert.deepEqual(quality.snapshot({ listings }).reasons, { invalid_currency: 1, missing_price: 1, not_offer: 1 });
});

test('Shopify has no implicit dollar price and refuses an unsafe handle or host', async t => {
  const product = { id: 1, title: 'RAM', handle: 'ram', variants: [{ id: 11, price: '10' }] };
  const { store } = mock(t, 'shop-invalid', () => Response.json({ products: [product, { ...product, handle: '..' }] }));
  const quality = startProviderQuality();
  const result = await quality.run(() => fetchShopifyProducts({ ...store, currency: undefined }));
  assert.equal(result.items.length, 0);
  assert.deepEqual(quality.snapshot().reasons, { invalid_currency: 1, invalid_link: 1 });
  await assert.rejects(fetchShopifyProducts({ ...store, domain: 'a.example.org@wrong.example.org' }), /host/);
});

test('Shopify skips nonmatching pages and detects repeated variant pages without losing distinct offers', async t => {
  const { ctx, store, requests, progress } = mock(t, 'shop-pages', url => {
    const page = Number(url.searchParams.get('page'));
    return Response.json({ products: [1, 2].map(id => ({
      id, title: id === 2 || page === 1 ? 'DDR4' : 'DDR5', handle: 'memory',
      variants: [{ id: 10 * id + Math.min(2, page), price: '100' }],
    })) });
  });
  const rows = await collectShopifyProducts({ ...ctx, limit: 2 }, store);
  assert.deepEqual(rows.map(r => r.externalId), ['1:12']);
  assert.deepEqual(requests.map(u => u.searchParams.get('page')), ['1', '2', '3']);
  assert.equal(progress.at(-1)?.phase, 'partial');
});

const woo = {
  id: 10, type: 'simple', name: 'DDR5', permalink: '/ram', sku: 'RAM-10', is_purchasable: true,
  prices: { price: '9900', regular_price: '12000', currency_code: 'USD', currency_minor_unit: 2 },
  is_in_stock: true,
};

test('WooCommerce expands only advertised variation IDs, retains links, stock, identifiers and region', async t => {
  const { ctx, store, requests } = mock(t, 'woo-variants', url => {
    if (!url.searchParams.has('include')) {
      return Response.json([
        { ...woo, type: 'variable', variations: [{ id: 11 }, { id: 12 }, { id: 12 }, { id: '20&x=1' }] },
        { ...woo, id: 21, is_password_protected: true },
        { ...woo, id: 22, permalink: 'https://other.example.org/bad' },
        { ...woo, id: 23, prices: { ...woo.prices, currency_code: 'CAD' } },
      ]);
    }
    const variation = { ...woo, type: 'variation', sku: 'M32', global_unique_id: '012345678912' };
    return Response.json([
      { ...variation, id: 11, permalink: '/ram?attribute_size=32', variation: 'Size: 32GB', low_stock_remaining: 2 },
      { ...variation, id: 12, permalink: '/ram?attribute_size=64', variation: 'Size: 64GB', is_on_backorder: true },
      { ...variation, id: 13 },
    ]);
  });
  const quality = startProviderQuality();
  const rows = await quality.run(() => collectWooProducts(ctx, store));
  assert.equal(requests.length, 2);
  assert.equal(requests[0]?.searchParams.get('search'), 'DDR5');
  const follow = requests[1]!;
  assert.equal(follow.pathname, '/wp-json/wc/store/v1/products');
  assert.equal(follow.searchParams.has('search'), false);
  assert.equal(follow.searchParams.get('type'), 'variation');
  assert.equal(follow.searchParams.get('include'), '11,12');
  const listings = normalize(rows);
  assert.deepEqual(listings.map(l => l.externalId), ['11', '12']);
  const [first, second] = listings;
  assert.equal(first?.url, 'https://woo-variants.example.org/ram?attribute_size=32');
  assert.equal(first?.title, 'DDR5 · Size: 32GB');
  assert.deepEqual(first?.price, { amount: 99, currency: 'USD' });
  assert.equal(first?.originalPrice?.amount, 120);
  assert.equal(first?.totalPrice, undefined);
  assert.equal(first?.quantity, 2);
  assert.equal(first?.availability, 'active');
  assert.deepEqual(first?.identifiers, { sku: 'M32', gtin: '012345678912' });
  assert.equal(second?.quantity, 0);
  assert.equal(second?.availability, undefined);
  const report = quality.snapshot({ listings });
  assert.deepEqual(report.reasons, { not_offer: 2, invalid_link: 1, invalid_currency: 1, unsupported_layout: 1 });
  assert.equal(report.unavailable, 1);
  assert.equal(report.sourceRows, 7);
});

test('WooCommerce follows local page numbers, ignores remote links and retains rows on later parse drift', async t => {
  const { ctx, store, requests, progress } = mock(t, 'woo-pages', url => {
    const page = Number(url.searchParams.get('page'));
    return page === 3 ? new Response('<html>denied</html>') : Response.json([woo, { ...woo, id: 100 + page }], {
      headers: { 'X-WP-TotalPages': '3', Link: '<https://other.example.org>; rel="next"' },
    });
  });
  const quality = startProviderQuality();
  const rows = await quality.run(() => collectWooProducts(ctx, store));
  assert.deepEqual(rows.map(r => r.externalId), ['10', '101', '102']);
  assert.deepEqual(requests.map(u => u.searchParams.get('page')), ['1', '2', '3']);
  assert.equal(progress.at(-1)?.phase, 'partial');
  assert.equal(quality.snapshot().duplicates, 1);
  assert.deepEqual(quality.snapshot().reasons, { parse_drift: 1 });
});

test('WooCommerce variation discovery shares the five-read cap and obeys cancellation', async t => {
  const { ctx, store, requests, progress } = mock(t, 'woo-cap', url => {
    const children = url.searchParams.get('include');
    return children
      ? Response.json(children.split(',').map(id => ({ ...woo, id: Number(id), type: 'variation' })))
      : Response.json([{ ...woo, type: 'variable', variations: Array.from({ length: 501 }, (_, i) => i + 100) }]);
  });
  const rows = await collectWooProducts({ ...ctx, limit: 500 }, store);
  assert.equal(requests.length, 5);
  assert.equal(rows.length, 400);
  assert.equal(progress.at(-1)?.phase, 'partial');
  await assert.rejects(collectWooProducts({ ...ctx, signal: AbortSignal.abort() }, store), { name: 'AbortError' });
  assert.equal(requests.length, 5);
});

test('three independent merchants stay offline without a corresponding store grant', async t => {
  const { retailProvider } = await import('../src/catalog/retail.js');
  const { ctx } = mock(t, 'unapproved-independent', () => { throw Error('must stay offline'); });
  const old = process.env.PC_SCOUT_MODE;
  process.env.PC_SCOUT_MODE = 'live';
  t.after(() => { if (old === undefined) delete process.env.PC_SCOUT_MODE; else process.env.PC_SCOUT_MODE = old; });
  const network = t.mock.method(globalThis, 'fetch', async () => { throw Error('unapproved'); });
  for (const id of ['memoryc-us', 'centralcomputer', 'titanrig']) {
    await assert.rejects(retailProvider(id, '{}').search(ctx), { code: 'fixture_only' });
    const grant = { until: new Date(Date.now() + 1000).toISOString(), permission: 'collection-comparison-and-history',
      region: 'US', currency: 'USD', route: 'woo', host: 'another.example.org' };
    await assert.rejects(retailProvider(id, JSON.stringify({ [id]: grant })).search(ctx), { code: 'fixture_only' });
  }
  assert.equal(network.mock.callCount(), 0);
});

test('WooCommerce continues a split child result before returning to its next parent page', async t => {
  const { ctx, store, requests } = mock(t, 'woo-continued', url => {
    const page = Number(url.searchParams.get('page'));
    const include = url.searchParams.get('include');
    const items = include
      ? (page === 1 ? [11, 12] : [12, 13]).map(id => ({ ...woo, id, type: 'variation', is_in_stock: id !== 13,
        low_stock_remaining: id === 11 ? 2 : null }))
      : [page === 1 ? { ...woo, type: 'variable', variations: [11, 12, 13] } : { ...woo, id: 99 }];
    return Response.json(items, { headers: { 'X-WP-TotalPages': '2' } });
  });
  const quality = startProviderQuality();
  const first = await quality.run(() => collectWooProducts(ctx, store));
  assert.deepEqual(first.map(row => row.externalId), ['11', '12', '13', '99']);
  assert.deepEqual(first.slice(0, 3).map(row => row.quantity), [2, undefined, 0]);
  assert.equal(quality.snapshot().duplicates, 1);
  assert.equal(quality.snapshot().capped, 0);
  assert.deepEqual(requests.map(url => [url.searchParams.get('include'), url.searchParams.get('page')]),
    [[null, '1'], ['11,12,13', '1'], ['11,12,13', '2'], [null, '2']]);
  const replay = await collectWooProducts(ctx, store);
  assert.deepEqual(replay, first);
});

for (const failure of ['missing', 'error', 'repeat']) {
  test('WooCommerce reports unvisited children on ' + failure, async t => {
    const { ctx, store, progress, requests } = mock(t, 'woo-' + failure, url => {
      if (!url.searchParams.has('include'))
        return Response.json([woo, { ...woo, id: 20, type: 'variable', variations: [11, 12] }]);
      if (failure === 'error') return new Response(null, { status: 500 });
      return Response.json([{ ...woo, id: 11, type: 'variation' }],
        { headers: { 'X-WP-TotalPages': failure === 'repeat' ? '3' : '1' } });
    });
    const quality = startProviderQuality();
    const rows = await quality.run(() => collectWooProducts(ctx, store));
    assert.equal(quality.snapshot().capped, failure === 'error' ? 2 : 1);
    assert.equal(requests.length, failure === 'repeat' ? 3 : 2);
    assert.equal(progress.at(-1)?.phase, 'partial');
    assert.deepEqual(rows.map(r => r.externalId), failure === 'error' ? ['10'] : ['10', '11']);
  });
}

test('Shopify preserves distinct option states but never certifies conflicting duplicate evidence', async t => {
  const { ctx, store, progress } = mock(t, 'shop-conflict', () => Response.json({ products: [
    { id: 1, title: 'DDR5', handle: 'kit', variants: [
      { id: 11, available: true, price: '20' }, { id: 12, available: false, price: '30' },
      { id: 11, available: false, price: '20' },
    ] },
  ] }));
  const rows = await collectShopifyProducts(ctx, store);
  assert.deepEqual(rows.map(r => r.externalId), ['1:11', '1:12']);
  assert.equal(rows[1]?.quantity, 0);
  assert.ok(progress.some(p => p.phase === 'partial'));
});
