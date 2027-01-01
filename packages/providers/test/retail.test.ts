import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { normalizeListing, type SearchContext } from '@pc-scout/core';
import { retailProfiles } from '../src/catalog/retail-profiles.js';
import { retailKind, retailProvider, retailSnapshot } from '../src/catalog/retail.js';
import { defaultRegistry } from '../src/catalog/index.js';
import { providerReadiness } from '../src/catalog/define.js';
import { startProviderQuality } from '../src/runtime/quality.js';
import { withRequestGuard } from '../src/runtime/request-guard.js';

const products: Record<string, string> = {
  'amazon-us': '/dp/A123456789', newegg: '/p/N82E10000000', 'newegg-ca': '/p/N82E10000000',
  microcenter: '/product/123456/kit', walmart: '/ip/ram/1234', bhphoto: '/c/product/1234-REG/x.html',
  adorama: '/memory1.html', 'aliexpress-us': '/item/12345.html',
  'alibaba-us': '/product-detail/test_1234.html', 'temu-us': '/memory-g-12345.html',
};
const header = 'id,title,price,link,seller_id,minimum_order_quantity,availability,mpn,shipping\n';
const snapshot = (id: string, seller = 's1', n = '1') => {
  const p = retailProfiles.find(p => p.id === id)!;
  return '001,32GB DDR5 Memory (2x16GB),99.99 ' + p.currency + ',https://' + p.domain +
    (products[id] ?? '/products/kit') + ',' + seller + ',' + n + ',in_stock,KIT-32,' +
    p.region + ':::0 ' + p.currency + '\n';
};
const ctx: SearchContext = {
  query: { mode: 'part', category: 'memory', q: 'DDR5 32GB' }, limit: 10, now: Date.now,
  signal: new AbortController().signal, budgetMs: 8000, log: () => {},
};

function live(t: TestContext) {
  for (const [k, v] of Object.entries({ PC_SCOUT_MODE: 'live', BESTBUY_API_KEY: 'mock' })) {
    const before = process.env[k];
    process.env[k] = v;
    t.after(() => { if (before === undefined) delete process.env[k]; else process.env[k] = before; });
  }
}

function configured(id: string, route = 'merchant') {
  return retailProvider(id, JSON.stringify({ [id]: {
    route, region: 'US', currency: 'USD', permission: 'collection-comparison-and-history',
    until: new Date(Date.now() + 120_000).toISOString(), ...(route === 'merchant' && { path: '/licensed/parts.csv' }),
  } }));
}

test('every merchant profile normalizes its regional offline contract and rejects an unrelated site', () => {
  assert.equal(new Set(retailProfiles.map(p => p.id)).size, retailProfiles.length);
  for (const p of retailProfiles) {
    assert.ok(defaultRegistry.get(p.id));
    assert.equal(providerReadiness(retailProvider(p.id, '{}')), 'fixture_only');
    if (!p.routes.includes('merchant')) continue;
    const file = header + snapshot(p.id);
    const rows = retailSnapshot(p.id, file, 'DDR5');
    assert.equal(rows.length, 1, p.id);
    const listing = normalizeListing(rows[0]!, {
      provider: { id: p.id, name: p.name, tier: 'T0', region: p.region }, kind: 'part',
    });
    assert.equal(listing?.price.currency, p.currency);
    assert.equal(listing?.totalPrice?.amount, 99.99);
    assert.equal(listing?.identifiers?.mpn, 'KIT-32');
    assert.equal(listing?.availability, 'active');
    assert.deepEqual(retailSnapshot(p.id, file.replace(p.domain, 'elsewhere.invalid')), []);
    assert.deepEqual(retailSnapshot(p.id, file.replace('99.99 ' + p.currency, '99.99 JPY')), []);
  }
});

test('marketplace seller scope, SKU and ASIN survive, wholesale minimums and ambiguous URLs do not', () => {
  const rows = retailSnapshot('amazon-us', header + snapshot('amazon-us') + snapshot('amazon-us', 's2'));
  assert.deepEqual(rows.map(row => row.externalId), ['s1:001', 's2:001']);
  assert.equal(rows[0]?.identifiers?.asin, 'A123456789');
  const canada = retailSnapshot('newegg-ca', header + snapshot('newegg-ca') + snapshot('newegg-ca', 's2'));
  assert.deepEqual(canada.map(row => row.externalId), ['s1:001', 's2:001']);
  assert.equal(retailSnapshot('newegg', header + snapshot('newegg'))[0]?.identifiers?.sku, 'N82E10000000');
  assert.deepEqual(retailSnapshot('temu-us', header + snapshot('temu-us', '')), []);
  for (const n of ['2', '', '10+']) assert.deepEqual(retailSnapshot('alibaba-us', header + snapshot('alibaba-us', 's', n)), []);
  for (const [id, product] of Object.entries(products)) {
    assert.deepEqual(retailSnapshot(id, header + snapshot(id).replace(product, '/search?q=ram')), []);
  }
});

test('approved merchant data goes through the real live normalizer and spends separate policy and feed reservations', async t => {
  live(t);
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url);
    return url.endsWith('robots.txt') ? new Response('User-agent: *\nAllow: /') : new Response(header + snapshot('newegg'));
  });
  const quality = startProviderQuality();
  let grants = 0;
  const result = await quality.run(() => withRequestGuard(() => { grants++; }, () => configured('newegg').search(ctx)));
  assert.equal(grants, 2);
  assert.equal(quality.snapshot(result).requests, 2);
  assert.deepEqual(calls, ['https://www.newegg.com/robots.txt', 'https://www.newegg.com/licensed/parts.csv']);
  assert.equal(result.listings[0]?.id, 'newegg:s1:001');
  assert.equal(result.listings[0]?.totalPrice?.amount, 99.99);
  await assert.rejects(retailProvider('newegg', '{}').search(ctx), { code: 'fixture_only' });
  assert.equal(calls.length, 2);
});

test('Best Buy AND keywords, pagination, overlap, price evidence, partial recovery and unknown shipping', async t => {
  live(t);
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const target = new URL(url);
    assert.equal(target.pathname, '/v1/products(search=DDR5&search=32GB&active=true)');
    const page = ++requests;
    assert.equal(target.searchParams.get('page'), String(page));
    if (page === 3) return new Response(null, { status: 429 });
    const row = { sku: 101, name: '32GB DDR5', salePrice: 90, regularPrice: 120, shippingCost: 5,
      url: 'https://www.bestbuy.com/site/ram/101.p', onlineAvailability: true };
    return Response.json({ currentPage: page, totalPages: 3, products: page === 1 ?
      [row, { ...row, url: 'https://bad.example.org/x' }] :
      [row, { ...row, sku: 102, url: 'https://www.bestbuy.com/site/item/102.p', shippingCost: null, homeDelivery: true, freeShipping: true }] });
  });
  const quality = startProviderQuality();
  const result = await quality.run(() => configured('bestbuy', 'api').search(ctx));
  assert.equal(result.truncated, true);
  assert.equal(result.pages, 2);
  assert.equal(result.listings.length, 2);
  assert.equal(result.listings[0]?.totalPrice?.amount, 95);
  assert.equal(result.listings[0]?.discountPct, 25);
  assert.equal(result.listings[0]?.availability, 'active');
  assert.equal(result.listings[1]?.totalPrice, undefined);
  const report = quality.snapshot(result);
  assert.equal(report.requests, 3);
  assert.equal(report.duplicates, 1);
  assert.equal(report.reasons.invalid_link, 1);
});

test('a memory kit for a laptop stays a part and a prebuilt with DDR5 stays a system', () => {
  const row = { externalId: 'test', url: 'https://www.memoryc.com/item' };
  assert.equal(retailKind({ ...row, title: 'DDR5 SO-DIMM 32GB laptop memory' }), 'part');
  assert.equal(retailKind({ ...row, title: '16GB RAM for MacBook Pro' }), 'part');
  assert.equal(retailKind({ ...row, title: 'Gaming PC RTX 4060 32GB DDR5' }), 'pc');
});

test('the ordinary doctor cannot label sold-out results usable', async t => {
  live(t);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ products: [
    { sku: 100, url: 'https://www.bestbuy.com/site/kit/100.p', name: 'DDR5 RAM', salePrice: 32,
      onlineAvailability: false, inStoreAvailability: false },
    { sku: 102, url: 'https://www.bestbuy.com/site/kit/103.p', name: 'DDR5 RAM', salePrice: 23 },
  ] }));
  const result = await configured('bestbuy', 'api').probe!(ctx.signal);
  assert.equal(result.received, 1);
  assert.equal(result.usable, 0);
  assert.equal(result.ok, false);
});
