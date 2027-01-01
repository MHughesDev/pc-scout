import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchShopifyProducts } from '../src/transports/shopify.js';
import { fetchWooProducts } from '../src/transports/woocommerce.js';
import { extractJsonLd, jsonLdToListings } from '../src/transports/json-ld.js';
import { rssItemToListing } from '../src/transports/rss.js';
import { retailProvider } from '../src/catalog/retail.js';

const options = { domain: 'merchant.example.org', providerId: 'mock-store', rateLimit: { rps: 10 } };
async function mockStore(payload: unknown, run: () => Promise<void>) {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async url => String(url).endsWith('/robots.txt')
      ? new Response('User-agent: *\nAllow: /') : Response.json(payload);
    await run();
  } finally { globalThis.fetch = original; }
}

test('Shopify has stable variant links and IDs, matching variant prices and stock, and repeat-page keys', async () => {
  const products = [{
    id: 10, handle: 'ram', title: 'DDR5 kit', vendor: 'Sample',
    variants: [
      { id: 11, title: '16GB', price: '79.99', available: false },
      { id: 12, available: true, title: '32GB', price: '123.45', compare_at_price: '149', sku: 'RAM32', barcode: '012345678912' },
      { id: 13, price: '' },
    ],
  }];
  await mockStore({ products }, async () => {
    const page = await fetchShopifyProducts({ ...options, limit: 1, currency: 'CAD' });
    assert.equal(page.hasMore, true);
    assert.equal(page.items.length, 2);
    const [a, b] = page.items;
    assert.equal(a?.quantity, 0);
    assert.equal(a?.externalId, '10:11');
    assert.equal(b?.externalId, '10:12');
    assert.equal(b?.quantity, undefined);
    assert.equal(a?.availability, undefined);
    assert.equal(b?.availability, 'active');
    assert.equal(b?.price, 123.45);
    assert.equal(b?.originalPrice, 149);
    assert.equal(b?.currency, 'CAD');
    assert.equal(b?.identifiers?.sku, 'RAM32');
    assert.equal(b?.identifiers?.gtin, '012345678912');
    assert.match(b!.url, /\?variant=12$/);
    const filtered = await fetchShopifyProducts({ ...options, currency: 'CAD', query: 'DDR5 32GB', limit: 1 });
    assert.equal(filtered.items.length, 1);
    assert.equal(filtered.cursorKey, page.cursorKey);
    assert.equal(filtered.items[0]?.externalId, b?.externalId);
    const empty = await fetchShopifyProducts({ ...options, currency: 'CAD', query: 'DDR4', limit: 1 });
    assert.equal(empty.items.length, 0);
    assert.equal(empty.cursorKey, page.cursorKey);
  });
});

test('WooCommerce scales integer minor units and skips undefined variants and malformed prices', async () => {
  const row = {
    id: 2, name: 'SSD', permalink: 'https://merchant.example.org/item', sku: 'SSD1',
    prices: { price: '12345', regular_price: '14000', currency_minor_unit: 2, currency_code: 'EUR' },
  };
  await mockStore([
    { ...row, is_in_stock: false }, { ...row, id: 3, type: 'variable' }, { ...row, id: 4, prices: null },
    { ...row, id: 5, prices: { ...row.prices, price: '' } },
    { ...row, id: 6, is_in_stock: true, is_purchasable: true, prices: { ...row.prices, currency_minor_unit: 0, currency_code: 'JPY' } },
  ], async () => {
    const { items } = await fetchWooProducts(options);
    assert.equal(items.length, 2);
    assert.equal(items[0]?.price, 123.45);
    assert.equal(items[0]?.originalPrice, 140);
    assert.equal(items[0]?.quantity, 0);
    assert.equal(items[1]?.price, 12345);
    assert.equal(items[1]?.availability, 'active');
    assert.equal(items[1]?.currency, 'JPY');
  });
});

test('JSON-LD rejects unsupported low prices and preserves distinct sellers and relative links', () => {
  const offers = [
    { price: '120', priceCurrency: 'USD', seller: { name: 'A' }, url: '/a', availability: 'https://schema.org/InStock' },
    { price: '95', priceCurrency: 'USD', seller: { name: 'B' }, url: '/b', availability: 'https://schema.org/OutOfStock' },
    { price: '99' }, { lowPrice: '1', priceCurrency: 'USD' }, { price: 3, priceCurrency: 'USD', url: 'javascript:void(0)' },
  ];
  const node = { '@type': 'Product', name: 'GPU', sku: 'GPU1', offers: { '@type': 'AggregateOffer', lowPrice: 1, offers } };
  const [parsed] = extractJsonLd('<script type="application/ld+json">' + JSON.stringify({ '@graph': [null, node] }) + '</script>');
  const found = jsonLdToListings(parsed!, 'https://merchant.example.org/gpu');
  assert.equal(found.length, 2);
  assert.equal(found[0]?.price, 120);
  assert.equal(found[0]?.availability, 'active');
  const ambiguous = jsonLdToListings({ name: 'GPU', offers: { ...offers[0], availability: 'NotInStock' } }, 'https://merchant.example.org/gpu');
  assert.equal(ambiguous[0]?.availability, undefined);
  assert.equal(found[0]?.url, 'https://merchant.example.org/a');
  assert.equal(found[1]?.quantity, 0);
  assert.notEqual(found[0]?.externalId, found[1]?.externalId);
});

test('Atom alternate links and regional feed currencies are preserved', () => {
  const link = [{ '@_rel': 'self', '@_href': 'https://merchant.example.org/feed' },
    { '@_rel': 'alternate', '@_href': 'https://merchant.example.org/ram' }];
  const offer = rssItemToListing({ title: '$125 - DDR5', link }, 'CA', true);
  assert.equal(offer?.url, 'https://merchant.example.org/ram');
  assert.equal(offer?.currency, 'CAD');
  assert.equal(offer?.listingType, 'classified');
  assert.equal(rssItemToListing({ title: '$10 off SSD', link }, 'US'), null);
  assert.equal(rssItemToListing({ title: '$175 GPU', link: { broken: {} } }, 'US'), null);
});

test('Best Buy preserves manufacturer, condition, UPC, shipping and local stock hints', async () => {
  const original = { ...process.env };
  try {
    process.env.BESTBUY_API_KEY = 'mock';
    process.env.PC_SCOUT_MODE = 'live';
    const row = {
      sku: 101, manufacturer: 'Example', modelNumber: 'MOD-1', upc: '012345678912', name: 'RAM DDR5 32GB',
      url: 'https://www.bestbuy.com/site/item/101.p', salePrice: 119, regularPrice: 150, condition: 'New',
      onlineAvailability: false, inStoreAvailability: true, freeShipping: false, shippingCost: 4,
    };
    await mockStore({ products: [row, { ...row, sku: 102, url: 'https://www.bestbuy.com/site/item/102.p', inStoreAvailability: false }, { ...row, sku: null }] }, async () => {
      const result = await retailProvider('bestbuy', JSON.stringify({
        bestbuy: { permission: 'collection-comparison-and-history', route: 'api', region: 'US', currency: 'USD',
          until: new Date(Date.now() + 60_000).toISOString() },
      })).search({
        query: { mode: 'part', category: 'memory' }, signal: new AbortController().signal, now: Date.now,
        budgetMs: 5000, limit: 5, log: () => {},
      });
      assert.equal(result.listings.length, 2);
      const [a, b] = result.listings;
      assert.equal(a?.identifiers?.upc, row.upc);
      assert.equal(a?.identifiers?.mpn, 'MOD-1');
      assert.equal(a?.condition, 'new');
      assert.equal(a?.shipping.localPickupOnly, true);
      assert.equal(a?.shipping.cost, undefined); // pickup-only rows cannot quote delivery
      assert.equal(b?.quantity, 0);
    });
  } finally {
    for (const name of ['PC_SCOUT_MODE', 'BESTBUY_API_KEY']) {
      if (original[name] === undefined) delete process.env[name];
      else process.env[name] = original[name];
    }
  }
});
