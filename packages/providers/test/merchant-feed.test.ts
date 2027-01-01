import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeListing } from '@pc-scout/core';
import { parseMerchantFeed } from '../src/transports/merchant-feed.js';
import { startProviderQuality } from '../src/runtime/quality.js';

const scope = {
  allowedHosts: ['store.example.org'], region: 'US', currency: 'USD', seller: 'Sample',
  now: Date.parse('2026-10-12T00:00Z'),
};
const base = 'https://store.example.org/item';
const header = 'id,title,link,price';
const rss = (items = '') => '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel>' + items + '</channel></rss>';
const item = (id: string, extra = '') =>
  '<item><g:id>' + id + '</g:id><g:item_group_id>0022</g:item_group_id>' +
  '<g:title>DDR5 memory</g:title><g:brand>Sample</g:brand><g:mpn>001A</g:mpn>' +
  '<g:gtin>012345678905</g:gtin><g:price>100.00 USD</g:price>' +
  '<g:link>' + base + '?color=red&amp;variant=' + id + '</g:link>' + extra + '</item>';

test('Merchant RSS keeps sibling offers, exact links and identifiers through normalization', () => {
  const input = rss(item('001',
    '<g:availability>in stock</g:availability><g:size>32GB (2x16GB)</g:size><g:color>Red</g:color>' +
    '<g:sale_price>79.95 USD</g:sale_price><g:shipping><g:country>US</g:country><g:price>5.05 USD</g:price></g:shipping>' +
    '<g:shipping><g:country>CA</g:country><g:price>0 USD</g:price></g:shipping>') +
    item('002', '<g:size>64GB</g:size><g:availability>out_of_stock</g:availability>') + item('003'));
  const rows = parseMerchantFeed(input, scope);
  assert.deepEqual(rows.map(row => row.externalId), ['001', '002', '003']);
  assert.equal(rows[0]?.structured?.itemGroupId, '0022');
  assert.equal(rows[1]?.quantity, 0);
  assert.equal(rows[1]?.availability, 'unavailable');
  assert.equal(rows[2]?.availability, undefined);
  assert.equal(rows[2]?.shippingCost, undefined);
  const listing = normalizeListing(rows[0]!, { provider: { id: 'm', name: 'Sample', tier: 'T0' }, kind: 'part' });
  assert.equal(listing?.url, base + '?color=red&variant=001');
  assert.match(listing!.title, /32GB \(2x16GB\) · Red/);
  assert.equal(listing?.identifiers?.gtin, '012345678905');
  assert.equal(listing?.identifiers?.mpn, '001A');
  assert.equal(listing?.availability, 'active');
  assert.equal(listing?.quantity, undefined);
  assert.equal(listing?.originalPrice?.amount, 100);
  assert.equal(listing?.discountPct, 20);
  assert.equal(listing?.price.amount, 79.95);
  assert.equal(listing?.totalPrice?.amount, 85);
  assert.deepEqual(listing?.shipping.shipsTo, ['US']);
  assert.equal(parseMerchantFeed(input, { ...scope, query: 'Sample 001a 64gb' })[0]?.externalId, '002');
});

test('Merchant text preserves quoted delimiters, escaped quotes and repeated shipping fields', () => {
  const source = '\uFEFF' + header + ',description,shipping,shipping(country:price),availability\r\n' +
    '001,"Monitor, 34""",' + base + ',199.99 USD,"IPS\r\npanel",US::Standard:5.50 USD,US:0 USD,in_stock\r\n' +
    '002,Monitor,' + base + ',210 USD,Wide,US:MO:Standard:0 USD,CA:1 USD,backorder';
  const [first, second] = parseMerchantFeed(source, scope);
  assert.equal(first?.title, 'Monitor, 34"');
  assert.equal(first?.description, 'IPS\r\npanel');
  assert.equal(first?.shippingCost, undefined); // conflicting nationwide quotes
  assert.equal(second?.shippingCost, undefined);
  assert.equal(second?.availability, undefined);
  assert.match(second!.title, /backorder/);
  const tsv = 'id\ttitle\tlink\tprice\tshipping(country:postal_code:price)\n1\tGPU\t' + base + '\t210 CAD\tCA:H1A*:0 CAD';
  const [foreign] = parseMerchantFeed(tsv, { ...scope, region: 'CA', currency: 'CAD' });
  assert.equal(foreign?.price, 210);
  assert.equal(foreign?.shippingCost, undefined);
});

test('Merchant sale windows need a valid interval and lower same-currency quote', () => {
  const read = (window: string, sale = '85 USD') => parseMerchantFeed(
    header + ',sale_price,sale_price_effective_date\n1,RAM,' + base + ',99 USD,' + sale + ',' + window, scope,
  )[0]?.price;
  assert.equal(read('2026-10-11T19:00-0500/2026-10-12T02:00Z'), 85);
  assert.equal(read('2026-10-10/2026-10-12'), 85);
  assert.equal(read('2026-10-11/2026-10-11'), 99);
  assert.equal(read('2026-10-13/2026-11-12'), 99);
  assert.equal(read('2026-02-31/2026-12-31'), 99);
  assert.equal(read('bad'), 99);
  assert.equal(read('', '103 USD'), 99);
  assert.equal(read('', '12 CAD'), 99);
  assert.equal(read('', '0 USD'), 99);
  assert.equal(read('', '1.005 USD'), 99);
});

test('Merchant diagnostics reconcile duplicate IDs, expiry, links, prices and search exclusions', () => {
  const quality = startProviderQuality();
  const input = [header, '1,RAM,' + base + ',25 USD', '1,RAM,' + base + ',25 USD',
    ',RAM,' + base + ',40 USD', '2,RAM,' + base + ',1 CAD', '3,RAM,' + base + ',1.001 USD',
    '4,SSD,' + base + ',45 USD', '5,RAM,' + base + ',14 USD,extra', '6,RAM,https://store.example.org.fake/item,3 USD',
    '7,RAM,https://user:secret@store.example.org/item,3 USD', '8,RAM,' + base + '?token=secret,3 USD',
    '9,RAM,http://store.example.org/item,3 USD', '10,RAM,https://store.example.org:8080/item,3 USD'];
  const rows = quality.run(() => parseMerchantFeed(input.join('\n'), { ...scope, query: 'ram' }));
  assert.equal(rows.length, 1);
  const stats = quality.snapshot({ listings: [], rawReceived: rows.length });
  assert.equal(stats.sourceRows, input.length - 1);
  assert.equal(stats.duplicates, 1);
  assert.deepEqual(stats.reasons, {
    missing_id: 1, invalid_currency: 1, missing_price: 1, query_mismatch: 1, parse_drift: 1, invalid_link: 5,
  });
  assert.deepEqual(parseMerchantFeed(rss(item('A', '<g:expiration_date>2026-01-01</g:expiration_date>')), scope), []);
});

test('Merchant layout errors differ from empty feeds and do not expose payloads', () => {
  assert.deepEqual(parseMerchantFeed(rss(), scope), []);
  assert.deepEqual(parseMerchantFeed(header, scope), []);
  const quality = startProviderQuality();
  const errors = [
    '<html>secret</html>', '<rss>', '<!DOCTYPE rss><rss/>', 'secret', header + ',id', header + '\n1,"secret',
  ];
  for (const text of errors) {
    assert.throws(() => quality.run(() => parseMerchantFeed(text, scope)), (err: Error) => !err.message.includes('secret'));
  }
  assert.equal(quality.snapshot().layoutErrors, errors.length);
});

test('reject XML payment plans and inconsistent minimums, never assume a free tier', () => {
  for (const extra of [
    '<g:installment><g:months>12</g:months></g:installment>',
    '<g:subscription_cost><g:period>month</g:period></g:subscription_cost>',
    '<g:minimum_order_quantity>1</g:minimum_order_quantity><g:moq>10</g:moq>',
    '<g:moq>1</g:moq><g:moq>5</g:moq>',
  ]) assert.deepEqual(parseMerchantFeed(rss(item('1', extra)), scope), []);
  const rate = (n: number) => '<g:shipping><g:country>US</g:country><g:price>' + n + ' USD</g:price></g:shipping>';
  assert.equal(parseMerchantFeed(rss(item('1', rate(0) + rate(5))), scope)[0]?.shippingCost, undefined);
  assert.equal(parseMerchantFeed(rss(item('1', rate(0) + rate(0))), scope)[0]?.shippingCost, 0);
});
