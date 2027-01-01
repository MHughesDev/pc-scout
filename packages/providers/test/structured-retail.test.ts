import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeListing, type SearchContext } from '@pc-scout/core';
import { extractJsonLdListings, jsonLdToListings } from '../src/transports/json-ld.js';
import { fetchSitemapListings } from '../src/transports/sitemap.js';
import { startProviderQuality } from '../src/runtime/quality.js';

const page = 'https://parts.example.org/products/memory';
const market = { region: 'US', currency: 'USD' };
const script = (nodes: unknown) => '<script type = "application/ld+json">' + JSON.stringify(nodes) + '</script>';
const product = { '@type': 'Product', name: 'DDR5 Memory', sku: 'kit' };
const offer = { '@type': 'Offer', price: '120.50', priceCurrency: 'USD' };
const shipping = {
  '@type': 'OfferShippingDetails',
  shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'US' },
  shippingRate: { '@type': 'MonetaryAmount', value: 0, currency: 'USD' },
};

test('resolve only on-page references, keep separate variants, quotes and identifiers through normalization', () => {
  const group = {
    '@type': 'ProductGroup', '@id': '#group', name: 'DDR5 Memory', brand: { name: 'Demo' },
    sku: 'PARENT', offers: { ...offer, price: 1 }, hasVariant: [
      { '@id': '#ram' },
      { '@type': 'Product', size: '16GB', sku: 'small', offers: {
        ...offer, url: '?size=16', availability: 'OutOfStock',
        shippingDetails: { ...shipping, shippingDestination: { addressCountry: 'CA' } },
      } },
    ],
  };
  const html = script({ '@graph': [
    { '@type': 'WebPage', mainEntity: { '@id': '#group' } }, group,
    { ...product, '@id': '#ram', size: '2x16GB', mpn: 'P-2', gtin12: '012345678912', offers: { '@id': '#offer' } },
    { ...offer, '@id': '#offer', url: '?size=32', itemCondition: 'https://schema.org/NewCondition',
      inventoryLevel: { value: 7 }, availability: 'https://schema.org/InStock', seller: { name: 'Demo Outlet' },
      priceSpecification: { '@type': 'UnitPriceSpecification', priceType: 'https://schema.org/StrikethroughPrice',
        price: 150, priceCurrency: 'USD' }, shippingDetails: { '@id': '#ship' } },
    { ...shipping, '@id': '#ship' },
    { ...product, name: 'Suggested product', offers: offer },
  ] });
  const rows = extractJsonLdListings(html, page, market);
  assert.equal(rows.length, 2);
  const [first, second] = rows;
  assert.notEqual(first!.externalId, second!.externalId);
  assert.equal(first!.structured?.brand, 'Demo');
  const listing = normalizeListing(first!, { kind: 'part', provider: { id: 'mock', name: 'Mock', tier: 'T6' } })!;
  assert.equal(listing.title, 'DDR5 Memory 2x16GB');
  assert.equal(listing.url, page + '?size=32');
  assert.deepEqual(listing.identifiers, { sku: 'kit', mpn: 'P-2', gtin: '012345678912' });
  assert.equal(listing.seller.name, 'Demo Outlet');
  assert.equal(listing.condition, 'new');
  assert.equal(listing.price.amount, 120.5);
  assert.equal(listing.originalPrice?.amount, 150);
  assert.equal(listing.quantity, 7);
  assert.equal(listing.availability, 'active');
  assert.equal(listing.shipping.free, true);
  assert.deepEqual(listing.shipping.shipsTo, ['US']);
  assert.equal(second!.quantity, 0);
  assert.equal(second!.shippingCost, undefined);
  assert.equal(second!.identifiers?.mpn, undefined);
});

test('standalone variants inherit group brand only, no guess for membership, range or destination rates', () => {
  const group = { '@type': 'ProductGroup', '@id': '#g', brand: 'Brand', sku: 'parent', offers: offer };
  const unit = { '@type': 'UnitPriceSpecification', price: '100.99', priceCurrency: 'USD' };
  const rows = extractJsonLdListings(script([group, {
    '@type': 'Product', isVariantOf: { '@id': '#g' }, name: '2x16GB memory',
    offers: { priceSpecification: [unit, { ...unit, price: 80, validForMemberTier: 'club' }] },
  }]), page, market);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.price, 100.99);
  assert.equal(rows[0]!.identifiers?.sku, undefined);
  assert.equal(rows[0]!.structured?.brand, 'Brand');
  for (const rule of [
    { ...shipping, shippingRate: { value: 0, currency: 'EUR' } },
    { ...shipping, shippingRate: { minValue: 0, maxValue: 7, currency: 'USD' } },
    { ...shipping, shippingDestination: { addressCountry: 'US', postalCode: '10001' } },
    [shipping, { ...shipping, shippingRate: { value: 10, currency: 'USD' } }],
  ]) {
    const [item] = jsonLdToListings({ ...product, offers: { ...offer, shippingDetails: rule } }, page, market);
    assert.equal(item!.shippingCost, undefined);
  }
});

test('distinguish invalid currency, offsite links, unpriced aggregates and missing layout in diagnostics', () => {
  const stats = startProviderQuality();
  stats.run(() => {
    const rows = jsonLdToListings({ ...product, offers: [
      { ...offer, priceCurrency: 'CAD' }, { ...offer, url: '//elsewhere.example.org/p' },
      { '@type': 'AggregateOffer', lowPrice: 2 }, { ...offer, validForMemberTier: 'club' },
      { priceSpecification: { '@type': 'UnitPriceSpecification', priceType: 'StrikethroughPrice', priceCurrency: 'USD', price: 9 } },
    ] }, page, market);
    assert.equal(rows.length, 0);
    assert.throws(() => extractJsonLdListings('<html>changed</html>', page), /structured product/);
  });
  assert.deepEqual(stats.snapshot().reasons, {
    invalid_currency: 1, invalid_link: 1, not_offer: 2, missing_price: 1, parse_drift: 1,
  });
});

const urls = (paths: string[]) => '<urlset>' + paths.map(u => '<url><loc>' + u + '</loc></url>').join('') + '</urlset>';
const index = (paths: string[]) => '<sitemapindex>' + paths.map(u => '<sitemap><loc>' + u + '</loc></sitemap>').join('') + '</sitemapindex>';

async function discover(host: string, responses: Record<string, string>, limit = 10) {
  const requests: string[] = [];
  const updates: Array<{ phase?: string; pages?: number }> = [];
  const ctx: SearchContext = {
    query: { mode: 'part', q: 'DDR5' }, limit, budgetMs: 5000, now: Date.now,
    signal: new AbortController().signal, log: () => {}, progress: p => updates.push(p),
  };
  const previous = globalThis.fetch;
  try {
    globalThis.fetch = async input => {
      const url = new URL(String(input));
      requests.push(url.href);
      if (url.origin !== host) throw new Error('Offsite request');
      if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /products/blocked\n');
      const body = responses[url.pathname + url.search];
      return body ? new Response(body) : new Response('', { status: 403 });
    };
    const rows = await fetchSitemapListings(ctx, {
      sitemapUrl: host + '/sitemap.xml', providerId: 'mock-' + new URL(host).hostname, ...market,
      rateLimit: { rps: 100 }, productPath: /^\/products\//, sitemapPath: /^\/products-\d+\.xml$/,
    });
    return { rows, requests, updates };
  } finally { globalThis.fetch = previous; }
}

test('sitemap discovery follows approved child pages, scopes URLs, deduplicates and retains earlier rows on refusal', async () => {
  const host = 'https://scoped.example.org';
  const { requests, rows, updates } = await discover(host, {
    '/sitemap.xml': index([host + '/other.xml', host + '/products-1.xml', host + '/products-1.xml', host + '/products-2.xml']),
    '/products-1.xml': urls(['https://bad.example.org/products/1', host + '/blog/1', host + '/products/1?token=bad',
      host + '/products/unsafe%2f..', host + '/products/ddr5']),
    '/products-2.xml': urls([host + '/products/ddr5', host + '/products/other']),
    '/products/ddr5': script({ ...product, offers: offer }),
  });
  assert.deepEqual(requests, ['/robots.txt', '/sitemap.xml', '/products-1.xml', '/products-2.xml',
    '/products/ddr5', '/products/other'].map(path => host + path));
  assert.equal(rows.length, 1);
  assert.deepEqual(updates.at(-1), { phase: 'partial', fetched: 1, pages: 4 });
});

test('stop at page cap and never request a disallowed product or follow an XML declaration', async () => {
  const host = 'https://small.example.org';
  const paths = Array.from({ length: 7 }, (_, i) => '/products/' + i);
  const { rows, updates } = await discover(host, {
    '/sitemap.xml': urls(paths.map(path => host + path)),
    ...Object.fromEntries(paths.map(path => [path, script({ ...product, offers: offer })])),
  });
  assert.equal(rows.length, 5);
  assert.equal(updates.at(-1)?.phase, 'partial');
  const blocked = 'https://blocked.example.org';
  await assert.rejects(discover(blocked, {
    '/sitemap.xml': urls([blocked + '/products/blocked']),
    '/products/blocked': script({ ...product, offers: offer }),
  }), /robots/i);
  await assert.rejects(discover('https://dtd.example.org', {
    '/sitemap.xml': '<!DOCTYPE urlset [<!ENTITY name "content">]><urlset></urlset>',
  }), /sitemap XML/);
});

test('tracked or expired product links cannot fragment history or revive a stale price', () => {
  const now = Date.UTC(2026, 1, 1);
  const rows = extractJsonLdListings(script({ ...product, offers: [
    { ...offer, url: '?variant=001&utm_source=tracking#ref' },
    { ...offer, url: '?variant=001' },
    { ...offer, url: '?variant=002&token=private' },
    { ...offer, url: '?variant=003', priceValidUntil: '2026-01-31' },
    { ...offer, url: '?variant=004', validFrom: '2026-02-03T01:00:00Z' },
  ] }), page, { ...market, now });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.url, page + '?variant=001');
  assert.match(rows[0]!.externalId, /^jsonld-[a-f0-9]{64}$/);
});
