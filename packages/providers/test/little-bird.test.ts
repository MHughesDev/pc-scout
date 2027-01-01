import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SearchContext } from '@pc-scout/core';
import { birdVariants } from '../src/transports/little-bird.js';
import { littleBirdTrial, retailProvider, providerReadiness, startProviderQuality } from '../src/index.js';

const ctx: SearchContext = {
  query: { mode: 'part', q: 'NVMe', category: 'storage', currency: 'AUD' }, limit: 10, budgetMs: 20_000,
  signal: new AbortController().signal, now: Date.now, log() {},
};
const expected = { handle: 'example-nvme', count: 2 };
const item = { id: 117, sku: 'WS-117', mpn: 'BR-117', title: '128GB', price: 85.7, price_currency: 'AUD',
  in_stock: true, available_quantity: 11, barcode: '4006381333931' };
const other = { ...item, id: 118, sku: 'WS-118', title: '256GB', mpn: 'BR-118', price: 190,
  in_stock: false, available_quantity: 0, barcode: '118' };
const product = { handle: expected.handle, title: 'Example NVMe SSD', vendor: 'Example', url: '/products/example-nvme',
  variants: [item, other], in_stock: true };

test('discovery gives no automatic history rights, variant stock is not a lot size', () => {
  const rows = birdVariants({ product }, expected, ctx);
  assert.equal(providerReadiness(retailProvider('littlebird-au', '{}')), 'fixture_only');
  assert.equal(providerReadiness(littleBirdTrial()), 'ready');
  assert.deepEqual(rows.map(r => [r.externalId, r.price, r.quantity, r.availability, r.identifiers?.gtin]),
    [['117', 85.7, 11, 'active', '4006381333931'], ['118', 190, 0, 'unavailable', undefined]]);
  assert.equal(rows[0]?.lotSize, undefined);
  assert.equal(rows[0]?.identifiers?.mpn, 'BR-117');
  assert.equal(rows[0]?.title, 'Example NVMe SSD · 128GB');
  assert.equal(rows[0]?.currency, 'AUD');
  assert.equal(rows[0]?.shippingCost, undefined);
  assert.equal(rows[0]?.condition, undefined);
});

test('refuse mismatched pages, conflicting stock, ambiguous ranges and accessory false positives', () => {
  const read = (patch: Record<string, unknown>) => birdVariants({ product: { ...product, ...patch } }, expected, ctx);
  for (const patch of [{ handle: 'other' }, { url: '/products/other' }, { url: 'https://elsewhere.invalid' },
    { variants: [item] }, { in_stock: false }]) assert.throws(() => read(patch));
  for (const patch of [{ price_currency: 'USD' }, { price: -1 }, { price: 1.005 }, { sku: null },
    { available_quantity: 0 }, { title: 'Default' }, { title: '128GB 256GB' }]) {
    assert.deepEqual(read({ variants: [{ ...item, ...patch }, other] }).map(r => r.externalId), ['118']);
  }
  for (const title of ['SSD Adapter', 'NVMe enclosure', 'NVMe SSD kit', 'SSD HAT', 'SSD cable']) {
    assert.equal(read({ title }).length, 0);
  }
});

test('scoped approved API requests use fixed destinations, enforce policy and ignore parent prices', async t => {
  const prev = process.env.PC_SCOUT_MODE;
  process.env.PC_SCOUT_MODE = 'live';
  const host = 'https://littlebirdelectronics.com.au';
  t.after(() => {
    if (prev === undefined) delete process.env.PC_SCOUT_MODE; else process.env.PC_SCOUT_MODE = prev;
  });
  const route = { permission: 'collection-comparison-and-history', route: 'api', currency: 'AUD', region: 'AU',
    until: new Date(Date.now() + 120_000).toISOString() };
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(url);
    assert.equal(init.redirect, 'error');
    if (url.endsWith('/robots.txt')) return new Response('# page <link>\nUser-agent: *\nDisallow: /private');
    if (url.endsWith('/example-nvme')) return Response.json({ product });
    return Response.json({ meta: { total: 1, per_page: 25, total_pages: 1, page: 1 },
      products: [{ handle: expected.handle, title: product.title, variant_count: 2, price: 1 }] });
  });
  const provider = retailProvider('littlebird-au', JSON.stringify({ 'littlebird-au': route }));
  assert.ok(!provider.supports({ ...ctx.query, regions: ['US'] }));
  assert.ok(provider.supports({ ...ctx.query, regions: ['AU'] }));
  const quality = startProviderQuality();
  const result = await quality.run(() => provider.search(ctx));
  assert.deepEqual(calls, [host + '/robots.txt', host + '/public-api/v1/products?q=NVMe&per_page=25&page=1',
    host + '/public-api/v1/products/example-nvme']);
  assert.equal(result.listings.length, 2);
  assert.deepEqual(result.listings.map(r => r.price.amount), [85.7, 190]);
  assert.equal(result.truncated, false);
  assert.equal(quality.snapshot(result).requests, 3);
});
